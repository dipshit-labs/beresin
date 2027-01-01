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

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

function registerSchemaDir(relativeDir, aliasPrefix) {
  const dirUrl = new URL(relativeDir, import.meta.url)
  const files = globSync('*.schema.json', { cwd: fileURLToPath(dirUrl) })
  for (const file of files) {
    const schema = readJson(file, dirUrl)
    ajv.addSchema(schema)
    ajv.addSchema(schema, `${aliasPrefix}${file}`)
  }
}

registerSchemaDir(
  '../../messaging/v2/schemas/',
  'https://schemas.beresin.example/messaging/v2/schemas/',
)
registerSchemaDir(
  '../../service-authoring/v2/schemas/',
  'https://schemas.beresin.example/service-authoring/v2/schemas/',
)

const scopeChangeSchema = readJson('./schemas/scope-change.schema.json')
ajv.addSchema(scopeChangeSchema)

const conformance = readJson('./conformance-cases.json')

const FORBIDDEN_CLIENT_KEYS = new Set([
  'analysis',
  'analysisRunId',
  'capacity',
  'citations',
  'contradictions',
  'convertedFromHoldId',
  'decidedByAccountId',
  'draft',
  'findings',
  'internalNotes',
  'policyRefs',
  'privateDraft',
  'selectedInternalNoteRefs',
  'sourceSuggestionId',
  'unknowns',
  'workSchedule',
  'workspaceId',
])

const getValidator = defName => {
  const uri = `${scopeChangeSchema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(uri)
  assert.ok(validate, `Missing schema definition ${uri}`)
  return validate
}

function assertValid(defName, value, label = defName) {
  const validate = getValidator(defName)
  assert.equal(validate(value), true, `${label}: ${ajv.errorsText(validate.errors)}`)
}

function assertRejected(defName, value, label = defName) {
  const validate = getValidator(defName)
  assert.equal(validate(value), false, `${label} unexpectedly validated against ${defName}`)
}

function materializeRejectedPayload(entry) {
  if ('payload' in entry) return entry.payload
  const clone = structuredClone(conformance.valid[entry.mutate.base])
  for (const key of entry.mutate.omit ?? []) {
    delete clone[key]
  }
  Object.assign(clone, entry.mutate.set ?? {})
  return clone
}

function assertNoForbiddenKeysDeep(value, forbiddenKeys, label) {
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      assertNoForbiddenKeysDeep(item, forbiddenKeys, `${label}[${index}]`)
    }
    return
  }
  for (const [key, child] of Object.entries(value)) {
    assert.ok(!forbiddenKeys.has(key), `${label} leaked forbidden key "${key}"`)
    assertNoForbiddenKeysDeep(child, forbiddenKeys, `${label}.${key}`)
  }
}

function assertValidFileRegionBounds(region, label) {
  assert.ok(region.left < region.right, `${label}: left must be < right`)
  assert.ok(region.top < region.bottom, `${label}: top must be < bottom`)
}

test('all valid fixtures satisfy their canonical scope-change v2 schemas', () => {
  const { valid } = conformance
  assertValid('ProjectIdentityBasis', valid.projectIdentityBasis)
  assertValid('ClientProjectIdentityView', valid.clientProjectIdentityView)
  assertValid('AnalyzeProjectFeedbackCommand', valid.analyzeCommand)
  assertValid('ProjectFeedbackEvidenceReadRequest', valid.evidenceReadRequest)
  assertValid('ProjectFeedbackEvidenceReadResponse', valid.evidenceReadResponse)
  assertValid('ScopeAnalysisStartedEvent', valid.eventStarted)
  assertValid('ScopeAnalysisCompletedEvent', valid.eventCompleted)
  assertValid('ScopeAnalysisResult', valid.feedbackSummaryResult)
  assertValid('PrivateChangeOfferSuggestion', valid.staleSuggestion)
  assertValid('ScopeAnalysisFailedEvent', valid.eventFailedStale)
  assertValid('ScopeAnalysisFailedEvent', valid.eventFailedProvider)
  assertValid('EditPrivateSuggestionRequest', valid.editSuggestionRequest)
  assertValid('DiscardPrivateSuggestionRequest', valid.discardSuggestionRequest)
  assertValid('ManualChangeOfferHandoffRequest', valid.manualHandoffRequest)
  assertValid('ManualChangeOfferHandoffResult', valid.manualHandoffResult)
  assertValid('ManualChangeOfferSendRequest', valid.manualSendFromHandoff)
  assertValid('ManualChangeOfferSendRequest', valid.manualSendWithoutAi)
  assertValid('DesignerChangeOfferView', valid.designerChangeOfferView)
  assertValid('ClientChangeOfferView', valid.clientChangeOfferView)
  assertValid('ClientChangeOfferDecisionRequest', valid.clientDecisionDecline)
  assertValid('ClientChangeOfferDecisionRequest', valid.clientDecisionAccept)
  assertValid('ChangeOfferDecisionResult', valid.decisionResultDeclined)
  assertValid('ChangeOfferDecisionResult', valid.decisionResultAccepted)
  for (const [index, problem] of valid.problemCases.entries()) {
    assertValid('Problem', problem, `problemCases[${index}]`)
  }
})

for (const entry of conformance.rejected) {
  test(`rejects invalid fixture: ${entry.name}`, () => {
    assertRejected(entry.def, materializeRejectedPayload(entry), entry.name)
  })
}

function assertCitationBound(citation, findingId, input) {
  if (citation.kind === 'FeedbackCitation') {
    assert.ok(
      input.feedbackSources.some(source => isDeepStrictEqual(source, citation.source)),
      `Finding ${findingId} cited unbound feedback source`,
    )
    if (citation.locator.kind === 'FileRegion') {
      assertValidFileRegionBounds(citation.locator, `finding.${findingId}.region`)
    }
    return
  }
  if (citation.kind === 'TermsCitation') {
    assert.equal(citation.source.projectId, input.projectId)
    assert.equal(citation.source.agreementId, input.agreementId)
    if (citation.role === 'EffectiveCurrentTerms') {
      assert.equal(
        citation.source.termsRevision,
        input.effectiveTermsBasis.termsRevision,
        `Finding ${findingId} EffectiveCurrentTerms citation must match input termsRevision`,
      )
      return
    }
    if (citation.role === 'OriginalAgreement') {
      assert.equal(
        citation.source.termsRevision,
        1,
        `Finding ${findingId} OriginalAgreement citation must reference termsRevision 1`,
      )
      return
    }
    assert.fail(`Finding ${findingId} has unexpected TermsCitation role ${citation.role}`)
  }
}

function assertFindingCitations(finding, input) {
  for (const citation of finding.citations) {
    assertCitationBound(citation, finding.findingId, input)
  }
  if (finding.classification === 'InScope' || finding.classification === 'OutOfScope') {
    assert.ok(
      finding.citations.some(
        citation => citation.kind === 'TermsCitation' && citation.role === 'EffectiveCurrentTerms',
      ),
      `Finding ${finding.findingId} must cite effective current terms`,
    )
  }
}

function assertContradictionCitations(contradiction, input) {
  for (const citation of contradiction.citations) {
    assertCitationBound(citation, contradiction.contradictionId, input)
  }
}

test('completed event binds findings, suggestions, and feedback citations to exact run input', () => {
  const { analyzeCommand, eventCompleted } = conformance.valid
  assert.equal(eventCompleted.commandId, analyzeCommand.commandId)
  assert.deepEqual(eventCompleted.input, analyzeCommand.input)
  assert.deepEqual(
    eventCompleted.payload.effectiveTermsBasis,
    analyzeCommand.input.effectiveTermsBasis,
  )
  assert.equal(eventCompleted.payload.runId, analyzeCommand.input.runId)
  assert.equal(eventCompleted.payload.mode, analyzeCommand.input.mode)
  assert.equal(eventCompleted.payload.projectRevision, analyzeCommand.input.projectRevision)

  for (const suggestion of eventCompleted.payload.suggestions) {
    assert.equal(suggestion.runId, analyzeCommand.input.runId)
  }

  const findingIds = new Set(eventCompleted.payload.findings.map(finding => finding.findingId))
  for (const finding of eventCompleted.payload.findings) {
    assertFindingCitations(finding, analyzeCommand.input)
  }

  for (const contradiction of eventCompleted.payload.contradictions) {
    assertContradictionCitations(contradiction, analyzeCommand.input)
  }

  for (const source of analyzeCommand.input.feedbackSources) {
    if (source.kind === 'PointAnnotationThread') {
      assert.equal(source.file.projectId, analyzeCommand.input.projectId)
      assertValidFileRegionBounds(source.region, `input.feedbackSources[${source.feedbackId}]`)
    } else {
      assert.equal(source.workVersion.projectId, analyzeCommand.input.projectId)
    }
  }

  for (const suggestion of eventCompleted.payload.suggestions) {
    assert.deepEqual(suggestion.effectiveTermsBasis, analyzeCommand.input.effectiveTermsBasis)
    assert.equal(suggestion.projectRevision, analyzeCommand.input.projectRevision)
    for (const id of suggestion.supportingFindingIds) {
      assert.ok(
        findingIds.has(id),
        `Suggestion ${suggestion.suggestionId} references unknown finding`,
      )
    }
  }
})

test('Client projections omit private Workspace, Hold, notes, draft, and analysis fields', () => {
  const {
    clientChangeOfferView,
    clientProjectIdentityView,
    decisionResultAccepted,
    decisionResultDeclined,
  } = conformance.valid
  assertNoForbiddenKeysDeep(
    clientProjectIdentityView,
    FORBIDDEN_CLIENT_KEYS,
    'clientProjectIdentityView',
  )
  assertNoForbiddenKeysDeep(clientChangeOfferView, FORBIDDEN_CLIENT_KEYS, 'clientChangeOfferView')
  assertNoForbiddenKeysDeep(
    decisionResultDeclined.changeOffer,
    FORBIDDEN_CLIENT_KEYS,
    'decisionResultDeclined.changeOffer',
  )
  assertNoForbiddenKeysDeep(
    decisionResultAccepted.changeOffer,
    FORBIDDEN_CLIENT_KEYS,
    'decisionResultAccepted.changeOffer',
  )
})

test('Accept increments effective terms revision while preserving original Agreement; Decline leaves basis unchanged', () => {
  const { decisionResultAccepted, decisionResultDeclined } = conformance.valid

  assert.equal(
    decisionResultDeclined.currentTermsBasis.termsRevision,
    decisionResultDeclined.changeOffer.baseTermsBasis.termsRevision,
  )
  assert.equal(decisionResultDeclined.originalAgreementTermsBasis.termsRevision, 1)
  assert.equal(decisionResultDeclined.effectiveAgreementDates.deliveryDate, '2027-01-12')

  assert.equal(
    decisionResultAccepted.currentTermsBasis.termsRevision,
    decisionResultAccepted.changeOffer.baseTermsBasis.termsRevision + 1,
  )
  assert.deepEqual(
    decisionResultAccepted.changeOffer.resultingTermsBasis,
    decisionResultAccepted.currentTermsBasis,
  )
  assert.equal(decisionResultAccepted.originalAgreementTermsBasis.termsRevision, 1)
  assert.equal(
    decisionResultAccepted.effectiveAgreementDates.deliveryDate,
    decisionResultAccepted.changeOffer.proposedTerms.deliveryDate,
  )
})

test('cross-Project reference, stale basis, stale feedback, and edit conflict cases encode valid Problem contracts', () => {
  const { semanticCases } = conformance
  const cases = [
    semanticCases.crossProjectFeedbackSource,
    semanticCases.staleTermsHandoff,
    semanticCases.staleFeedbackEvidence,
    semanticCases.manualEditConflict,
  ]
  for (const [index, entry] of cases.entries()) {
    assertValid(
      'Problem',
      {
        type: 'about:blank',
        code: entry.expectedProblem.code,
        status: entry.expectedProblem.status,
        title: 'Contract semantic rejection',
      },
      `semanticCases[${index}].expectedProblem`,
    )
  }
  assert.notEqual(
    semanticCases.crossProjectFeedbackSource.projectId,
    semanticCases.crossProjectFeedbackSource.foreignProjectId,
  )
  assert.ok(
    semanticCases.staleTermsHandoff.submittedExpectedBasis.termsRevision <
      semanticCases.staleTermsHandoff.currentEffectiveTermsBasis.termsRevision,
  )
  assert.ok(
    semanticCases.staleFeedbackEvidence.boundFeedbackRevision <
      semanticCases.staleFeedbackEvidence.currentFeedbackRevision,
  )
  assert.ok(
    semanticCases.manualEditConflict.submittedExpectedManualEditRevision <
      semanticCases.manualEditConflict.currentManualEditRevision,
  )
})

test('failed analysis events preserve manual send path without AI sourceSuggestionId', () => {
  const { eventFailedProvider, eventFailedStale, manualSendWithoutAi } = conformance.valid
  assert.equal(eventFailedStale.payload.retryable, false)
  assert.equal(eventFailedStale.payload.manualWorkflowAvailable, true)
  assert.equal(eventFailedProvider.payload.retryable, true)
  assert.equal(eventFailedProvider.payload.manualWorkflowAvailable, true)
  assert.equal('sourceSuggestionId' in manualSendWithoutAi, false)
})
