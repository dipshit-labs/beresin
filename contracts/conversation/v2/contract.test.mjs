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

function loadBundledOpenApi(openapiPath) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        redocly,
        'bundle',
        '--config',
        'contracts/http/redocly.yaml',
        openapiPath,
        '--ext',
        'json',
        '--component-renaming-conflicts-severity=error',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )
}

const v2Bundle = loadBundledOpenApi('contracts/http/v2/openapi.yaml')
const v2Ajv = new Ajv2020({ strict: false })
addFormats(v2Ajv)
v2Ajv.addSchema(v2Bundle, 'v2/openapi.json')
const validateHttpV2Problem = v2Ajv.getSchema('v2/openapi.json#/components/schemas/Problem')
assert.ok(validateHttpV2Problem, 'Missing bundled HTTP v2 Problem validator')

const conversationSchema = readJson('./schemas/conversation.schema.json')
const conformance = readJson('./conformance-cases.json')

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })) {
  const schema = readJson(file, messagingSchemaDir)
  ajv.addSchema(schema)
  ajv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}
ajv.addSchema(conversationSchema)

function getDefValidator(defName) {
  const uri = `${conversationSchema.$id}#/$defs/${defName}`
  const validate = ajv.getSchema(uri)
  assert.ok(validate, `Missing schema validator for ${uri}`)
  return validate
}

function assertValid(defName, value, label = defName) {
  const validate = getDefValidator(defName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function assertInvalid(defName, value, label = defName) {
  const validate = getDefValidator(defName)
  assert.equal(validate(value), false, `${label} unexpectedly passed schema validation`)
}

const ALLOWED_ERROR_CODES = new Set(conversationSchema.$defs.ErrorCode.enum)

function sameSourceRef(a, b) {
  return a.kind === b.kind && a.id === b.id && a.revision === b.revision
}

function collectCitations(snapshot) {
  const citations = []
  for (const turn of snapshot.turns) {
    citations.push(...turn.citations)
    for (const finding of turn.findings ?? []) {
      citations.push(...finding.citations)
    }
  }
  if (snapshot.activeSummary) {
    citations.push(...snapshot.activeSummary.preservedCitations)
  }
  for (const batch of snapshot.editBatches) {
    for (const group of batch.groups) {
      citations.push(...group.citations)
    }
  }
  for (const check of snapshot.advisoryChecks) {
    for (const finding of check.findings) {
      citations.push(...finding.citations)
    }
  }
  return citations
}

function validateDependencyGraph(groups) {
  const byId = new Map(groups.map(group => [group.changeGroupId, group]))
  for (const group of groups) {
    for (const depId of group.dependsOn) {
      if (!byId.has(depId)) {
        return { code: 'invalid_change_group_reference', ok: false }
      }
    }
  }
  const visiting = new Set()
  const visited = new Set()
  function visit(id) {
    if (visiting.has(id)) return false
    if (visited.has(id)) return true
    visiting.add(id)
    for (const depId of byId.get(id).dependsOn) {
      if (!visit(depId)) return false
    }
    visiting.delete(id)
    visited.add(id)
    return true
  }
  for (const id of byId.keys()) {
    if (!visit(id)) {
      return { code: 'dependency_cycle_invalid', ok: false }
    }
  }
  return { ok: true }
}

function checkAcceptDependencies(byId, acceptSet, rejectSet) {
  for (const id of acceptSet) {
    if (rejectSet.has(id)) {
      return { code: 'conflicting_group_decision', ok: false }
    }
    for (const depId of byId.get(id).changeGroup.dependsOn) {
      if (rejectSet.has(depId)) {
        return { code: 'conflicting_group_decision', ok: false }
      }
      if (!acceptSet.has(depId) && byId.get(depId).status !== 'Accepted') {
        return { code: 'incomplete_dependency_closure', ok: false }
      }
    }
  }
  return { ok: true }
}

function sameDraftBasis(a, b) {
  return a.commissionId === b.commissionId && a.draftRevision === b.draftRevision
}

function evaluateDecision(batch, currentDraftBasis, request) {
  if (
    !sameDraftBasis(request.expectedDraftBasis, currentDraftBasis) ||
    !sameDraftBasis(batch.basedOnDraftBasis, currentDraftBasis)
  ) {
    return { code: 'stale_draft_revision', ok: false }
  }
  const graph = validateDependencyGraph(batch.groups.map(item => item.changeGroup))
  if (!graph.ok) return graph

  const byId = new Map(batch.groups.map(item => [item.changeGroup.changeGroupId, item]))
  const acceptSet = new Set(request.acceptGroupIds)
  const rejectSet = new Set(request.rejectGroupIds)
  if ([...acceptSet, ...rejectSet].some(id => !byId.has(id))) {
    return { code: 'invalid_change_group_reference', ok: false }
  }
  return checkAcceptDependencies(byId, acceptSet, rejectSet)
}

function checkSourceAccess(snapshot, sourceRef) {
  if (sourceRef.kind === 'Brief' && sourceRef.id === conformance.fixtures.briefId) {
    return { ok: true }
  }
  const match = snapshot.availableSources.find(item => sameSourceRef(item.source, sourceRef))
  if (!match || match.selectionState === 'revoked') {
    return { code: 'source_access_denied', ok: false }
  }
  if (
    match.source.kind === 'InternalNote' &&
    (match.selectionState !== 'selected' || !match.selectedByDesigner)
  ) {
    return { code: 'internal_note_not_selected', ok: false }
  }
  return { ok: true }
}

test('valid conversation snapshot honors schema, scope, compaction, attribution, and profile assumptions', () => {
  const snapshot = conformance.valid.conversationSnapshot
  assertValid('GetConversationResponse', snapshot, 'conversationSnapshot')

  // Scope consistency across turns, summary, batches, and checks.
  for (const record of [
    snapshot.currentContextBinding,
    ...snapshot.turns,
    snapshot.activeSummary,
    ...snapshot.editBatches,
    ...snapshot.advisoryChecks,
  ]) {
    assert.equal(record.workspaceId, snapshot.workspaceId)
    assert.equal(record.commissionId, snapshot.commissionId)
    assert.equal(record.conversationId, snapshot.conversationId)
  }

  // Unselected Internal Note B must never appear in selectedSources or citations.
  const unselectedNoteB = snapshot.availableSources.find(
    item => item.source.id === conformance.fixtures.noteBId,
  )
  assert.ok(unselectedNoteB)
  assert.equal(unselectedNoteB.selectionState, 'unselected')
  assert.equal(unselectedNoteB.selectedByDesigner, false)
  assert.equal(
    snapshot.currentContextBinding.selectedSources.some(
      ref => ref.id === conformance.fixtures.noteBId,
    ),
    false,
  )
  for (const citation of collectCitations(snapshot)) {
    assert.notEqual(citation.source.id, conformance.fixtures.noteBId)
    assert.notEqual(citation.source.id, conformance.fixtures.revokedFileId)
  }

  // Compaction preserves referenced turn IDs and original evidence while updating current facts.
  const turnIds = new Set(snapshot.turns.map(turn => turn.turnId))
  for (const compactedId of snapshot.activeSummary.compactedTurnIds) {
    assert.ok(turnIds.has(compactedId), `Compacted turn ${compactedId} missing from history`)
  }
  assert.equal(snapshot.activeSummary.preservedCitations[0].source.revision, 1)
  assert.equal(snapshot.activeSummary.currentContextBinding.briefVersion, 2)

  // Every edit batch dependency graph is valid and affectedTermKeys match ChangeGroup.terms keys.
  for (const batch of snapshot.editBatches) {
    const graph = validateDependencyGraph(batch.groups.map(group => group.changeGroup))
    assert.equal(graph.ok, true, `Invalid dependency graph: ${graph.code}`)
    for (const group of batch.groups) {
      assert.deepEqual(
        [...group.affectedTermKeys].toSorted(),
        Object.keys(group.changeGroup.terms).toSorted(),
      )
    }
  }

  // Profile assumptions stay visibly unapproved in the contract draft.
  for (const profile of snapshot.profileAssumptions) {
    assert.equal(profile.approvalStatus, 'proposed_unapproved')
  }

  // Distinct Finding kinds preserve citation expectations.
  const agentTurn = snapshot.turns.find(turn => turn.authorKind === 'CommissionAgent')
  assert.deepEqual(
    agentTurn.findings.map(finding => finding.kind),
    ['Fact', 'Calculation', 'Suggestion'],
  )
  assert.equal(agentTurn.findings[2].citations.length, 0)
})

test('valid operational payloads and client projection satisfy schema and invariants', () => {
  const { valid } = conformance
  assertValid('PostConversationMessageRequest', valid.postMessageRequest)
  assertValid('PostConversationMessageResponse', valid.changedContextMessageResponse)
  assertValid('UpdateSelectedSourcesRequest', valid.updateSelectedSourcesRequest)
  assertValid('UpdateSelectedSourcesResponse', valid.updateSelectedSourcesResponse)
  assertValid('DecideProposedEditGroupsRequest', valid.partialBatchDecisionRequest)
  assertValid('DecideProposedEditGroupsResponse', valid.partialBatchDecisionResponse)
  assertValid('DecideProposedEditGroupsResponse', valid.replayedDecisionResponse)
  assertValid('CompareProposedEditsResponse', valid.staleAutosaveCompareResponse)
  assertValid('AdvisoryConsistencyCheck', valid.inferenceUnavailableCheck)
  assertValid('DismissAdvisoryFindingRequest', valid.dismissFindingRequest)
  assertValid('DismissAdvisoryFindingResponse', valid.dismissFindingResponse)
  assertValid('ClientCommissionProjection', valid.clientProjection)

  // Dependent groups accepted together and independent group rejected atomically advance Draft revision by 1.
  const batch = valid.conversationSnapshot.editBatches[0]
  assert.equal(
    evaluateDecision(batch, batch.basedOnDraftBasis, valid.partialBatchDecisionRequest).ok,
    true,
  )
  assert.equal(
    valid.partialBatchDecisionResponse.resultingDraftBasis.draftRevision,
    valid.partialBatchDecisionResponse.previousDraftBasis.draftRevision + 1,
  )

  // Replay preserves the exact recorded Draft revision without a second increment.
  assert.equal(valid.replayedDecisionResponse.replayed, true)
  assert.deepEqual(
    valid.replayedDecisionResponse.resultingDraftBasis,
    valid.partialBatchDecisionResponse.resultingDraftBasis,
  )

  // Stale autosave comparison never mutates the Draft and requires refresh or regenerate.
  assert.equal(valid.staleAutosaveCompareResponse.comparisonStatus, 'Stale')
  assert.equal(valid.staleAutosaveCompareResponse.draftMutated, false)
  assert.equal(valid.staleAutosaveCompareResponse.requiresRefreshOrRegenerate, true)
})

test('problem payloads conform to bundled HTTP v2 Problem schema and declared error codes', () => {
  for (const item of conformance.problemCases) {
    assert.equal(
      validateHttpV2Problem(item.problem),
      true,
      `${item.name}: ${JSON.stringify(validateHttpV2Problem.errors)}`,
    )
    assert.equal(
      ALLOWED_ERROR_CODES.has(item.problem.code),
      true,
      `${item.name}: undeclared ErrorCode ${item.problem.code}`,
    )
  }
})

test('semantic rejections catch partial dependent choice, conflicts, cycles, stale drafts, and unauthorized sources', () => {
  const snapshot = conformance.valid.conversationSnapshot
  const batch = snapshot.editBatches[0]

  for (const item of conformance.semanticRejections) {
    if (item.request) {
      const basis = item.currentDraftBasis ?? batch.basedOnDraftBasis
      const result = evaluateDecision(batch, basis, item.request)
      assert.equal(result.ok, false, `${item.name} unexpectedly allowed`)
      assert.equal(result.code, item.expectedCode, item.name)
    } else if (item.groups) {
      const result = validateDependencyGraph(item.groups)
      assert.equal(result.ok, false, `${item.name} unexpectedly allowed`)
      assert.equal(result.code, item.expectedCode, item.name)
    } else if (item.sourceRef) {
      const result = checkSourceAccess(snapshot, item.sourceRef)
      assert.equal(result.ok, false, `${item.name} unexpectedly allowed`)
      assert.equal(result.code, item.expectedCode, item.name)
    } else {
      assert.fail(`Unhandled semantic rejection case: ${item.name}`)
    }
  }
})

test('schema rejections block privacy leaks, approval confusion, cloned #190 terms, and implicit mutations', () => {
  const { valid } = conformance
  const bases = {
    activeSummary: valid.conversationSnapshot.activeSummary,
    agentTurn: valid.conversationSnapshot.turns[1],
    batch: valid.conversationSnapshot.editBatches[0],
    designerTurn: valid.conversationSnapshot.turns[0],
    inferenceUnavailableCheck: valid.inferenceUnavailableCheck,
    partialBatchDecisionRequest: valid.partialBatchDecisionRequest,
    partialBatchDecisionResponse: valid.partialBatchDecisionResponse,
    postMessageRequest: valid.postMessageRequest,
  }
  const defaultBaseByDef = {
    ConversationTurn: 'designerTurn',
    ProposedEditBatch: 'batch',
    WorkingContextSummary: 'activeSummary',
  }

  for (const item of conformance.schemaRejections) {
    let payload
    if (Object.hasOwn(item, 'payload')) {
      payload = item.payload
    } else {
      const baseKey = item.base ?? defaultBaseByDef[item.schemaDef]
      assert.ok(baseKey && bases[baseKey], `Missing base for ${item.name}`)
      payload = structuredClone(bases[baseKey])
      if (item.deleteKey) delete payload[item.deleteKey]
      if (item.mutate) payload[item.mutate.path] = item.mutate.value
      if (item.mutate2) payload[item.mutate2.path] = item.mutate2.value
    }
    assertInvalid(item.schemaDef, payload, item.name)
  }
})
