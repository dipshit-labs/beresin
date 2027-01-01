import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const readJson = (path, base = import.meta.url) =>
  JSON.parse(readFileSync(new URL(path, base), 'utf8'))

const agreementSchema = readJson('./schemas/agreement.schema.json')
const lexicalTermsSchema = readJson('../../service-authoring/v2/schemas/lexical-terms.schema.json')
const proposalSchema = readJson('../../proposal/v2/schemas/proposal.schema.json')
const serviceAuthoringSchema = readJson(
  '../../service-authoring/v2/schemas/service-authoring.schema.json',
)
const conformance = readJson('./conformance-cases.json')

const ajv = new Ajv2020({ allErrors: true, strict: true })
addFormats(ajv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })) {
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

function getValidator(defName) {
  const validate = ajv.getSchema(`${agreementSchema.$id}#/$defs/${defName}`)
  assert.ok(validate, `Missing schema definition ${defName}`)
  return validate
}

function assertValid(defName, value, label = defName) {
  const validate = getValidator(defName)
  assert.equal(
    validate(value),
    true,
    `${label} should be valid: ${JSON.stringify(validate.errors)}`,
  )
}

function assertInvalid(defName, value, label = defName) {
  const validate = getValidator(defName)
  assert.equal(validate(value), false, `${label} should be rejected`)
}

const { ids, fixtures } = conformance

const authoritativeTermsDatedV2 = {
  ...fixtures.frozenTermsDatedV2,
  offerTerms: fixtures.clientTermsDatedV2.offerTerms,
}

const authoritativeTermsUndated = {
  ...fixtures.frozenTermsUndated,
  offerTerms: fixtures.clientTermsUndated.offerTerms,
}

const validAgreementDated = {
  acceptedAt: '2027-01-06T09:00:00Z',
  agreementDates: { deliveryDate: '2027-01-19', startDate: '2027-01-11' },
  agreementId: ids.agreementDated,
  clientAccountId: ids.clientAccount,
  commissionId: ids.commissionDated,
  convertedFromHoldId: ids.holdDatedV2,
  proposalId: ids.proposalDated,
  proposalVersionId: ids.proposalVersionV2,
  terms: authoritativeTermsDatedV2,
  version: 2,
  workspaceId: ids.workspaceA,
}

const validAgreementUndated = {
  acceptedAt: '2027-01-06T12:00:00Z',
  agreementDates: null,
  agreementId: ids.agreementUndated,
  clientAccountId: ids.clientAccount,
  commissionId: ids.commissionUndated,
  convertedFromHoldId: null,
  proposalId: ids.proposalUndated,
  proposalVersionId: ids.proposalVersionUndatedV1,
  terms: authoritativeTermsUndated,
  version: 1,
  workspaceId: ids.workspaceA,
}

const validClientAgreementDated = {
  acceptedAt: '2027-01-06T09:00:00Z',
  agreementDates: { deliveryDate: '2027-01-19', startDate: '2027-01-11' },
  agreementId: ids.agreementDated,
  clientAccountId: ids.clientAccount,
  commissionId: ids.commissionDated,
  proposalId: ids.proposalDated,
  proposalVersionId: ids.proposalVersionV2,
  terms: fixtures.clientTermsDatedV2,
  version: 2,
}

const validProjectDated = {
  agreementDates: { deliveryDate: '2027-01-19', startDate: '2027-01-11' },
  agreementId: ids.agreementDated,
  clientAccountId: ids.clientAccount,
  commissionId: ids.commissionDated,
  convertedFromHoldId: ids.holdDatedV2,
  createdAt: '2027-01-06T09:00:00Z',
  currentTerms: authoritativeTermsDatedV2,
  includedRevisionCount: 2,
  milestones: fixtures.initialMilestones,
  projectId: ids.projectDated,
  proposalVersion: fixtures.proposalVersionRefV2,
  status: 'To Do',
  usedRevisions: 0,
  workspaceId: ids.workspaceA,
}

const validProjectUndated = {
  agreementDates: null,
  agreementId: ids.agreementUndated,
  clientAccountId: ids.clientAccount,
  commissionId: ids.commissionUndated,
  convertedFromHoldId: null,
  createdAt: '2027-01-06T12:00:00Z',
  currentTerms: authoritativeTermsUndated,
  includedRevisionCount: 1,
  milestones: fixtures.initialMilestonesUndated,
  projectId: ids.projectUndated,
  proposalVersion: fixtures.proposalVersionRefUndated,
  status: 'To Do',
  usedRevisions: 0,
  workspaceId: ids.workspaceA,
}

const validClientProjectDated = {
  agreementDates: { deliveryDate: '2027-01-19', startDate: '2027-01-11' },
  agreementId: ids.agreementDated,
  commissionId: ids.commissionDated,
  createdAt: '2027-01-06T09:00:00Z',
  currentTerms: fixtures.clientTermsDatedV2,
  includedRevisionCount: 2,
  milestones: fixtures.initialMilestones,
  projectId: ids.projectDated,
  proposalVersion: fixtures.proposalVersionRefV2,
  status: 'To Do',
  usedRevisions: 0,
}

const FORBIDDEN_CLIENT_KEYS = new Set([
  'workspaceId',
  'hold',
  'holdId',
  'convertedFromHoldId',
  'capacity',
  'capacitySoftLimit',
  'workSchedule',
  'externalWork',
  'internalNotes',
  'draft',
  'draftRevision',
  'analysisRuns',
  'agentGuidance',
  'privatePolicyGuidance',
  'effectivePolicyRef',
  'sourcePolicyRef',
  'fieldSources',
  'termsDocument',
  'claimToken',
  'storageKey',
])

function findForbiddenKeys(value, found = []) {
  if (!value || typeof value !== 'object') return found
  if (Array.isArray(value)) {
    for (const item of value) findForbiddenKeys(item, found)
    return found
  }
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_CLIENT_KEYS.has(key)) found.push(key)
    findForbiddenKeys(entry, found)
  }
  return found
}

// Pure reference evaluator for the M10.1 contract rules (does not execute Go, HTTP, or PostgreSQL).
function buildWorld() {
  return {
    [ids.commissionDated]: {
      agreementCount: 0,
      attachedFiles: new Set([ids.fileAttachedDated]),
      clientAccountId: ids.clientAccount,
      clientBound: true,
      clientEmail: 'rina@client.example',
      legacyOrigin: 'v2_account',
      projectCount: 0,
      status: 'Open',
      workspaceId: ids.workspaceA,
      hold: {
        expiresAt: '2027-01-08T09:00:00Z',
        proposalVersionId: ids.proposalVersionV2,
        status: 'Active',
      },
      versions: {
        [ids.proposalVersionV1]: {
          dated: true,
          expiresAt: '2027-01-07T09:00:00Z',
          status: 'Superseded',
          ref: {
            commissionId: ids.commissionDated,
            kind: 'ProposalVersion',
            proposalId: ids.proposalDated,
            proposalVersionId: ids.proposalVersionV1,
            version: 1,
          },
        },
        [ids.proposalVersionV2]: {
          dated: true,
          expiresAt: '2027-01-08T09:00:00Z',
          ref: fixtures.proposalVersionRefV2,
          status: 'Valid',
        },
      },
    },
    [ids.commissionLegacyCutover]: {
      agreementCount: 1,
      attachedFiles: new Set(),
      clientAccountId: ids.clientAccount,
      clientBound: true,
      clientEmail: 'rina@client.example',
      hold: null,
      legacyOrigin: 'v1_explicit_cutover',
      projectCount: 1,
      status: 'Agreed',
      workspaceId: ids.workspaceA,
      versions: {
        [ids.legacyProposalVersionV1]: {
          dated: false,
          expiresAt: '2026-12-25T09:00:00Z',
          legacyV1: true,
          ref: fixtures.legacyProposalVersionRefV1,
          status: 'Accepted',
        },
      },
    },
    [ids.commissionLegacyIsolated]: {
      agreementCount: 0,
      attachedFiles: new Set(),
      clientAccountId: null,
      clientBound: false,
      clientEmail: 'rina@client.example',
      hold: null,
      legacyOrigin: 'v1_isolated_legacy',
      projectCount: 0,
      status: 'Open',
      versions: {},
      workspaceId: ids.workspaceA,
    },
    [ids.commissionUndated]: {
      agreementCount: 0,
      attachedFiles: new Set(),
      clientAccountId: ids.clientAccount,
      clientBound: true,
      clientEmail: 'rina@client.example',
      hold: null,
      legacyOrigin: 'v2_account',
      projectCount: 0,
      status: 'Open',
      workspaceId: ids.workspaceA,
      versions: {
        [ids.proposalVersionUndatedV1]: {
          dated: false,
          expiresAt: '2027-01-09T09:00:00Z',
          ref: fixtures.proposalVersionRefUndated,
          status: 'Valid',
        },
      },
    },
  }
}

function hydrateState(state) {
  const world = buildWorld()
  const dated = world[ids.commissionDated]
  if (state === 'agreed_dated_v2') {
    dated.status = 'Agreed'
    dated.versions[ids.proposalVersionV2].status = 'Accepted'
    dated.hold.status = 'Locked'
    dated.agreementCount = 1
    dated.projectCount = 1
  } else if (state === 'open_dated_declined_v2') {
    dated.versions[ids.proposalVersionV2].status = 'Declined'
    dated.hold.status = 'Released'
  } else if (state === 'open_dated_missing_hold_v2') {
    dated.hold = null
  }
  return world
}

function checkActorSession(actor, commission) {
  if (!actor.authenticated) return { code: 'unauthorized', httpStatus: 401 }
  if (!actor.emailVerified) return { code: 'email_verification_required', httpStatus: 403 }
  if (!commission) return { code: 'not_found', httpStatus: 404 }
  return null
}

function authorize(actor, commission, operation) {
  const sessionError = checkActorSession(actor, commission)
  if (sessionError) return sessionError

  const isOwningDesigner =
    actor.workspaceId !== null && actor.workspaceId === commission.workspaceId
  const isOwningClient =
    commission.clientBound &&
    commission.clientAccountId !== null &&
    actor.accountId === commission.clientAccountId

  const checkDecision = () => {
    if (isOwningDesigner && !isOwningClient) {
      return { code: 'client_role_required', httpStatus: 403 }
    }
    return isOwningClient ? null : { code: 'not_found', httpStatus: 404 }
  }
  const checks = {
    accept_proposal: checkDecision,
    decline_proposal: checkDecision,
    download_file: () =>
      isOwningDesigner || isOwningClient ? null : { code: 'not_found', httpStatus: 404 },
    read_client_commission: () => (isOwningClient ? null : { code: 'not_found', httpStatus: 404 }),
    read_designer_commission: () =>
      isOwningDesigner ? null : { code: 'not_found', httpStatus: 404 },
    update_project_milestone: () => ({ code: 'out_of_scope_project_write', httpStatus: 501 }),
  }
  const check = checks[operation]
  return check ? check() : { code: 'invalid_request', httpStatus: 400 }
}

function hasActionableHold(commission, versionId, version, nowMs) {
  return (
    !version.dated ||
    (commission.hold !== null &&
      commission.hold.proposalVersionId === versionId &&
      commission.hold.status === 'Active' &&
      Date.parse(commission.hold.expiresAt) > nowMs)
  )
}

function evaluateRead(entry, commission) {
  if (entry.operation === 'read_client_commission') {
    const nowMs = Date.parse(entry.now)
    assert.ok(Number.isFinite(nowMs), `Missing explicit clock 'now' for ${entry.name}`)
    const actionableEntry =
      commission.status === 'Open'
        ? (Object.entries(commission.versions).find(
            ([, v]) => v.status === 'Valid' && nowMs < Date.parse(v.expiresAt),
          ) ?? null)
        : null
    const actionable = actionableEntry?.[0] ?? null
    const canAccept = actionableEntry
      ? hasActionableHold(commission, actionableEntry[0], actionableEntry[1], nowMs)
      : false
    const availableActions = {
      actionableProposalVersionId: actionable,
      canAcceptProposal: canAccept,
      canDeclineProposal: actionable !== null,
      canRequestChanges: actionable !== null,
    }
    assertValid(
      'ClientAvailableActions',
      availableActions,
      `availableActions for read case ${entry.name}`,
    )
    const extra =
      commission.legacyOrigin === 'v1_explicit_cutover'
        ? {
            legacyOrigin: commission.legacyOrigin,
            preservedProposalVersionIds: Object.keys(commission.versions),
          }
        : { actionableProposalVersionId: actionable, availableActions }
    return { httpStatus: 200, projection: 'client', ...extra }
  }
  if (entry.operation === 'read_designer_commission') {
    return {
      clientBound: commission.clientBound,
      httpStatus: 200,
      legacyOrigin: commission.legacyOrigin,
      projection: 'designer',
    }
  }
  if (!commission.attachedFiles.has(entry.target.fileId)) {
    return { code: 'not_found', httpStatus: 404 }
  }
  return { cacheControl: 'no-store', contentDisposition: 'attachment', httpStatus: 200 }
}

function rejectNonActionableVersion(commission, version, nowMs) {
  if (commission.status !== 'Open') return { code: 'commission_not_open', httpStatus: 409 }

  if (version.status === 'Valid' && nowMs >= Date.parse(version.expiresAt)) {
    version.status = 'Expired'
    if (commission.hold && commission.hold.status === 'Active') {
      commission.hold.status = 'Released'
    }
    return {
      agreementCount: commission.agreementCount,
      code: 'proposal_version_expired',
      holdStatus: commission.hold?.status ?? null,
      httpStatus: 409,
      projectCount: commission.projectCount,
      proposalStatus: version.status,
    }
  }

  const terminalCodes = {
    Declined: 'proposal_version_declined',
    Expired: 'proposal_version_expired',
    Superseded: 'proposal_version_superseded',
  }
  const code = terminalCodes[version.status]
  if (!code) return null
  return {
    agreementCount: commission.agreementCount,
    code,
    httpStatus: 409,
    projectCount: commission.projectCount,
  }
}

function applyDecision(entry, commission, version, nowMs) {
  if (entry.operation === 'decline_proposal') {
    version.status = 'Declined'
    if (commission.hold && commission.hold.status === 'Active') {
      commission.hold.status = 'Released'
    }
    return {
      agreementCount: commission.agreementCount,
      commissionStatus: commission.status,
      holdStatus: commission.hold?.status ?? null,
      httpStatus: 200,
      projectCount: commission.projectCount,
      proposalStatus: version.status,
    }
  }

  const holdInvalid = !hasActionableHold(commission, entry.target.proposalVersionId, version, nowMs)
  if (holdInvalid) {
    return {
      agreementCount: commission.agreementCount,
      code: 'proposal_version_not_actionable',
      httpStatus: 409,
      projectCount: commission.projectCount,
    }
  }

  if (version.dated) commission.hold.status = 'Locked'
  version.status = 'Accepted'
  commission.status = 'Agreed'
  commission.agreementCount += 1
  commission.projectCount += 1
  return {
    agreementCount: commission.agreementCount,
    commissionStatus: commission.status,
    holdStatus: commission.hold?.status ?? null,
    httpStatus: 200,
    projectCount: commission.projectCount,
    projectStatus: 'To Do',
    proposalStatus: version.status,
    replayed: false,
  }
}

function evaluateCase(entry) {
  const world = hydrateState(entry.state)
  const commission = world[entry.target.commissionId]
  const denied = authorize(entry.actor, commission, entry.operation)
  if (denied) return denied

  if (entry.operation !== 'accept_proposal' && entry.operation !== 'decline_proposal') {
    return evaluateRead(entry, commission)
  }

  if (
    entry.target.bodyProposalVersionId !== entry.target.proposalVersionId ||
    entry.target.bodyCommissionId !== entry.target.commissionId
  ) {
    return { code: 'invalid_request', httpStatus: 400 }
  }

  const requestBody = {
    proposalVersion: {
      commissionId: entry.target.bodyCommissionId,
      kind: entry.target.bodyProposalVersionKind ?? 'ProposalVersion',
      proposalId: entry.target.bodyProposalId,
      proposalVersionId: entry.target.bodyProposalVersionId,
      version: entry.target.bodyVersion,
    },
    ...(entry.operation === 'decline_proposal'
      ? {
          decision: entry.target.decision,
          ...(entry.target.note !== undefined ? { note: entry.target.note } : {}),
        }
      : {}),
  }
  const requestDef =
    entry.operation === 'accept_proposal' ? 'AcceptProposalRequest' : 'DeclineProposalRequest'
  assertValid(requestDef, requestBody, `${entry.name} request body`)

  const version = commission.versions[entry.target.proposalVersionId]
  if (!version) return { code: 'not_found', httpStatus: 404 }

  if (
    entry.target.bodyCommissionId !== version.ref.commissionId ||
    entry.target.bodyProposalVersionId !== version.ref.proposalVersionId ||
    entry.target.bodyProposalId !== version.ref.proposalId ||
    entry.target.bodyVersion !== version.ref.version ||
    (entry.target.bodyProposalVersionKind !== undefined &&
      entry.target.bodyProposalVersionKind !== version.ref.kind)
  ) {
    return { code: 'invalid_request', httpStatus: 400 }
  }
  if (
    entry.operation === 'accept_proposal' &&
    commission.status === 'Agreed' &&
    version.status === 'Accepted'
  ) {
    return {
      agreementCount: commission.agreementCount,
      commissionStatus: commission.status,
      holdStatus: commission.hold?.status ?? null,
      httpStatus: 200,
      projectCount: commission.projectCount,
      projectStatus: 'To Do',
      proposalStatus: version.status,
      replayed: true,
    }
  }

  const nowMs = Date.parse(entry.now)
  const rejected = rejectNonActionableVersion(commission, version, nowMs)
  if (rejected) return rejected

  return applyDecision(entry, commission, version, nowMs)
}

function stepAcceptV2(commission) {
  const v2 = commission.versions[ids.proposalVersionV2]
  if (commission.status === 'Agreed' && v2.status === 'Accepted') return { code: null, status: 200 }
  if (commission.status !== 'Open') return { code: 'commission_not_open', status: 409 }
  if (v2.status === 'Superseded') return { code: 'proposal_version_superseded', status: 409 }
  if (v2.status === 'Declined') return { code: 'proposal_version_declined', status: 409 }

  commission.hold.status = 'Locked'
  v2.status = 'Accepted'
  commission.status = 'Agreed'
  commission.agreementCount = 1
  commission.projectCount = 1
  return { code: null, status: 200 }
}

function stepSendV3(commission) {
  if (commission.status !== 'Open') return { code: 'commission_not_open', status: 409 }
  const v3Id = '30000000-0000-4000-8000-000000000604'
  commission.versions[ids.proposalVersionV2].status = 'Superseded'
  commission.versions[v3Id] = {
    dated: true,
    expiresAt: '2027-01-09T09:00:00Z',
    status: 'Valid',
    ref: {
      commissionId: ids.commissionDated,
      kind: 'ProposalVersion',
      proposalId: ids.proposalDated,
      proposalVersionId: v3Id,
      version: 3,
    },
  }
  commission.hold = {
    expiresAt: '2027-01-09T09:00:00Z',
    proposalVersionId: v3Id,
    status: 'Active',
  }
  return { code: null, status: 201 }
}

const SERIALIZED_NOW_MS = Date.parse('2027-01-06T09:00:00Z')

function stepDeclineV2(commission) {
  const v2 = commission.versions[ids.proposalVersionV2]
  const rejected = rejectNonActionableVersion(commission, v2, SERIALIZED_NOW_MS)
  if (rejected) return { code: rejected.code, status: rejected.httpStatus }
  v2.status = 'Declined'
  if (commission.hold && commission.hold.status === 'Active') {
    commission.hold.status = 'Released'
  }
  return { code: null, status: 200 }
}

function runSerializedPair(initialState, ops) {
  const commission = hydrateState(initialState)[ids.commissionDated]
  const handlers = {
    accept_v2: stepAcceptV2,
    decline_v2: stepDeclineV2,
    request_changes_v2: stepDeclineV2,
    send_v3: stepSendV3,
  }
  const results = ops.map(op => handlers[op](commission))
  return {
    agreementCount: commission.agreementCount,
    codes: results.map(r => r.code),
    holdStatus: commission.hold?.status ?? null,
    projectCount: commission.projectCount,
    statuses: results.map(r => r.status),
  }
}

test('upstream FrozenProposalTermsSnapshot and PublicResolvedLexicalTermsDocument validate fixtures', () => {
  const validateFrozen = ajv.getSchema(
    `${serviceAuthoringSchema.$id}#/$defs/FrozenProposalTermsSnapshot`,
  )
  const validatePublicLexical = ajv.getSchema(
    `${lexicalTermsSchema.$id}#/$defs/PublicResolvedLexicalTermsDocument`,
  )
  assert.ok(validateFrozen)
  assert.ok(validatePublicLexical)
  assert.equal(
    validateFrozen(fixtures.frozenTermsDatedV2),
    true,
    JSON.stringify(validateFrozen.errors),
  )
  assert.equal(
    validateFrozen(fixtures.frozenTermsUndated),
    true,
    JSON.stringify(validateFrozen.errors),
  )
  assert.equal(
    validatePublicLexical(fixtures.clientTermsDatedV2.resolvedTerms),
    true,
    JSON.stringify(validatePublicLexical.errors),
  )
  assert.equal(
    validatePublicLexical(fixtures.clientTermsUndated.resolvedTerms),
    true,
    JSON.stringify(validatePublicLexical.errors),
  )
})

test('ProposalVersionRef and exact-version decision requests accept valid shapes and reject mismatches', () => {
  assertValid('ProposalVersionRef', fixtures.proposalVersionRefV2)
  assertInvalid(
    'ProposalVersionRef',
    { ...fixtures.proposalVersionRefV2, kind: 'Proposal' },
    'wrong kind',
  )
  assertInvalid(
    'ProposalVersionRef',
    { ...fixtures.proposalVersionRefV2, version: 0 },
    'zero version',
  )
  assertInvalid(
    'ProposalVersionRef',
    { ...fixtures.proposalVersionRefV2, extra: true },
    'extra property',
  )

  assertValid('AcceptProposalRequest', { proposalVersion: fixtures.proposalVersionRefV2 })
  assertInvalid('AcceptProposalRequest', {}, 'missing proposalVersion')
  assertInvalid(
    'AcceptProposalRequest',
    { confirm: true, proposalVersion: fixtures.proposalVersionRefV2 },
    'extra accept field',
  )

  assertValid('DeclineProposalRequest', {
    decision: 'Decline',
    proposalVersion: fixtures.proposalVersionRefV2,
  })
  assertValid('DeclineProposalRequest', {
    decision: 'Decline',
    note: 'Budget changed this quarter.',
    proposalVersion: fixtures.proposalVersionRefV2,
  })
  assertValid('DeclineProposalRequest', {
    decision: 'RequestChanges',
    note: 'Please move delivery to January 22.',
    proposalVersion: fixtures.proposalVersionRefV2,
  })
  assertInvalid(
    'DeclineProposalRequest',
    { decision: 'RequestChanges', proposalVersion: fixtures.proposalVersionRefV2 },
    'RequestChanges missing note',
  )
  assertInvalid(
    'DeclineProposalRequest',
    { decision: 'RequestChanges', note: '   ', proposalVersion: fixtures.proposalVersionRefV2 },
    'RequestChanges blank note',
  )
  assertInvalid(
    'DeclineProposalRequest',
    {
      decision: 'RequestChanges',
      note: 'a'.repeat(1001),
      proposalVersion: fixtures.proposalVersionRefV2,
    },
    'note over 1000 chars',
  )
  assertInvalid(
    'DeclineProposalRequest',
    { decision: 'Accept', proposalVersion: fixtures.proposalVersionRefV2 },
    'wrong decision enum',
  )
})

test('AgreementRecord, ProjectIdentityBasis, and ProposalAcceptanceResult enforce dated Hold conversion invariants', () => {
  assertValid('AgreementRecord', validAgreementDated, 'dated AgreementRecord')
  assertValid('AgreementRecord', validAgreementUndated, 'undated AgreementRecord')
  assertInvalid(
    'AgreementRecord',
    { ...validAgreementDated, convertedFromHoldId: null },
    'dated Agreement missing convertedFromHoldId',
  )
  assertInvalid(
    'AgreementRecord',
    { ...validAgreementUndated, convertedFromHoldId: ids.holdDatedV2 },
    'undated Agreement with convertedFromHoldId',
  )
  assertInvalid(
    'AgreementRecord',
    { ...validAgreementDated, terms: fixtures.frozenTermsDatedV2 },
    'AgreementRecord missing canonical offerTerms',
  )
  const itemizedAuthoritativeTerms = {
    ...authoritativeTermsDatedV2,
    offerTerms: {
      ...authoritativeTermsDatedV2.offerTerms,
      lineItemDetailVisibility: 'itemized',
    },
    visibleLineItems: [
      {
        additionalWorkingDays: 1,
        kind: 'add_on',
        label: 'Extra color variation',
        lineAmount: { amount: 250000, currency: 'IDR' },
        quantity: 1,
      },
    ],
  }
  assertValid(
    'AuthoritativeProposalTermsSnapshot',
    itemizedAuthoritativeTerms,
    'itemized authoritative terms preserve visibleLineItems',
  )
  const { visibleLineItems: _omittedAuthLineItems, ...itemizedAuthWithoutLineItems } =
    itemizedAuthoritativeTerms
  assertInvalid(
    'AuthoritativeProposalTermsSnapshot',
    itemizedAuthWithoutLineItems,
    'itemized authoritative terms missing visibleLineItems',
  )
  assertInvalid(
    'AuthoritativeProposalTermsSnapshot',
    {
      ...authoritativeTermsDatedV2,
      visibleLineItems: itemizedAuthoritativeTerms.visibleLineItems,
    },
    'total_only authoritative terms forbid visibleLineItems',
  )

  assertValid('ProjectIdentityBasis', validProjectDated, 'dated ProjectIdentityBasis')
  assertValid('ProjectIdentityBasis', validProjectUndated, 'undated ProjectIdentityBasis')
  assertInvalid(
    'ProjectIdentityBasis',
    { ...validProjectDated, status: 'In Progress' },
    'non-initial status',
  )
  assertInvalid(
    'ProjectIdentityBasis',
    { ...validProjectDated, usedRevisions: 1 },
    'non-zero usedRevisions',
  )
  assertInvalid(
    'ProjectIdentityBasis',
    {
      ...validProjectDated,
      milestones: [{ ...fixtures.initialMilestones[0], status: 'Done' }],
    },
    'non-Pending initial milestone',
  )

  assertValid(
    'ProposalAcceptanceResult',
    { agreement: validAgreementDated, hold: fixtures.holdLockedV2, project: validProjectDated },
    'dated acceptance with Locked hold',
  )
  assertValid(
    'ProposalAcceptanceResult',
    { agreement: validAgreementUndated, hold: null, project: validProjectUndated },
    'undated acceptance with null hold',
  )
  assertInvalid(
    'ProposalAcceptanceResult',
    { agreement: validAgreementDated, hold: fixtures.holdActiveV2, project: validProjectDated },
    'dated acceptance with Active hold',
  )
  assertInvalid(
    'ProposalAcceptanceResult',
    { agreement: validAgreementDated, hold: null, project: validProjectDated },
    'dated acceptance with null hold',
  )
  assertInvalid(
    'ProposalAcceptanceResult',
    { agreement: validAgreementUndated, hold: fixtures.holdLockedV2, project: validProjectUndated },
    'undated acceptance with non-null hold',
  )
})

test('Client projections omit Workspace, Hold, Capacity, Draft, Analysis, and internal policy references', () => {
  const clientAcceptance = {
    agreement: validClientAgreementDated,
    project: validClientProjectDated,
  }
  assertValid('ClientProposalAcceptanceResult', clientAcceptance)
  assert.deepEqual(findForbiddenKeys(clientAcceptance), [])

  assertInvalid(
    'ClientProposalAcceptanceResult',
    { ...clientAcceptance, hold: fixtures.holdLockedV2 },
    'leaked hold on client acceptance',
  )
  assertInvalid(
    'ClientAgreementView',
    { ...validClientAgreementDated, workspaceId: ids.workspaceA },
    'leaked workspaceId on client agreement',
  )
  assertInvalid(
    'ClientAgreementView',
    { ...validClientAgreementDated, convertedFromHoldId: ids.holdDatedV2 },
    'leaked convertedFromHoldId on client agreement',
  )
  assertInvalid(
    'ClientTermsProjection',
    fixtures.frozenTermsDatedV2,
    'leaked effectivePolicyRef/sourcePolicyRef on client terms',
  )
  assertValid('ClientTermsProjection', fixtures.clientTermsDatedV2, 'dated client terms')
  assertValid('ClientTermsProjection', fixtures.clientTermsUndated, 'undated client terms')
  assert.equal(
    fixtures.clientTermsDatedV2.offerTerms.scope,
    'Three editorial spot illustrations for the Q1 feature article.',
  )
  assert.ok(fixtures.clientTermsDatedV2.offerTerms.deliverables.length >= 1)
  assert.notEqual(fixtures.clientTermsDatedV2.offerTerms.extraRevisionPrice, null)
  const { offerTerms: _omittedOfferTerms, ...clientTermsWithoutOffer } = fixtures.clientTermsDatedV2
  assertInvalid('ClientTermsProjection', clientTermsWithoutOffer, 'client terms missing offerTerms')

  assertValid('LegacyClientTermsProjection', fixtures.legacyClientTermsV1, 'v1 legacy client terms')
  const itemizedClientTerms = {
    ...fixtures.clientTermsDatedV2,
    offerTerms: {
      ...fixtures.clientTermsDatedV2.offerTerms,
      lineItemDetailVisibility: 'itemized',
    },
    visibleLineItems: [
      {
        additionalWorkingDays: 1,
        kind: 'add_on',
        label: 'Extra color variation',
        lineAmount: { amount: 250000, currency: 'IDR' },
        quantity: 1,
      },
    ],
  }
  assertValid('ClientTermsProjection', itemizedClientTerms, 'itemized client terms with line items')
  const { visibleLineItems: _omittedLineItems, ...itemizedWithoutLineItems } = itemizedClientTerms
  assertInvalid(
    'ClientTermsProjection',
    itemizedWithoutLineItems,
    'itemized client terms missing visibleLineItems',
  )
  assertInvalid(
    'ClientTermsProjection',
    {
      ...fixtures.clientTermsDatedV2,
      visibleLineItems: itemizedClientTerms.visibleLineItems,
    },
    'total_only client terms with visibleLineItems',
  )
  assertInvalid(
    'LegacyClientTermsProjection',
    { ...fixtures.legacyClientTermsV1, serviceRevision: 1 },
    'legacy terms with invented serviceRevision',
  )
  assertInvalid(
    'LegacyClientTermsProjection',
    { ...fixtures.legacyClientTermsV1, frozenAt: '2026-12-20T09:00:00Z' },
    'legacy terms with invented frozenAt',
  )
  assertInvalid(
    'LegacyClientTermsProjection',
    { ...fixtures.legacyClientTermsV1, baseEstimatedTurnaroundWorkingDays: 5 },
    'legacy terms with invented base turnaround',
  )
  assertInvalid(
    'LegacyClientTermsProjection',
    { ...fixtures.legacyClientTermsV1, totalEstimatedTurnaroundWorkingDays: 5 },
    'legacy terms with invented total turnaround',
  )

  const clientProposalView = {
    agreementDates: { deliveryDate: '2027-01-19', startDate: '2027-01-11' },
    expiresAt: '2027-01-08T09:00:00Z',
    ref: fixtures.proposalVersionRefV2,
    sentAt: '2027-01-05T09:00:00Z',
    status: 'Valid',
    terms: fixtures.clientTermsDatedV2,
  }
  assertValid('ClientProposalVersionView', clientProposalView)
  assertInvalid(
    'ClientProposalVersionView',
    { ...clientProposalView, status: 'Declined' },
    'Declined without decline record',
  )
  assertInvalid(
    'ClientProposalVersionView',
    {
      ...clientProposalView,
      decline: { decision: 'Decline', declinedAt: '2027-01-06T09:00:00Z' },
    },
    'Valid with decline record',
  )

  const designerProposalViewUndated = {
    agreementDates: null,
    expiresAt: '2027-01-09T09:00:00Z',
    hold: null,
    ref: fixtures.proposalVersionRefUndated,
    sentAt: '2027-01-06T09:00:00Z',
    status: 'Valid',
    terms: authoritativeTermsUndated,
  }
  assertValid('DesignerProposalVersionView', designerProposalViewUndated)
  assert.deepEqual(
    validProjectUndated.milestones.map(m => m.label),
    fixtures.clientTermsUndated.offerTerms.milestones.map(m => m.label),
  )
  const maxLenLabel = 'A'.repeat(200)
  assertValid(
    'InitialMilestone',
    { ...fixtures.initialMilestonesUndated[0], label: maxLenLabel },
    '200-char milestone label matching Proposal limit',
  )
  assertInvalid(
    'InitialMilestone',
    { ...fixtures.initialMilestonesUndated[0], label: 'A'.repeat(201) },
    '201-char milestone label exceeding Proposal limit',
  )
  assertInvalid(
    'DesignerProposalVersionView',
    { ...designerProposalViewUndated, hold: fixtures.holdActiveV2 },
    'undated designer proposal with non-null hold',
  )

  const clientCommission = {
    activeView: 'client',
    agreement: null,
    clientAccountId: ids.clientAccount,
    commissionId: ids.commissionDated,
    createdAt: '2027-01-04T09:00:00Z',
    files: [fixtures.fileMetadataAttached],
    latestProposalVersion: clientProposalView,
    legacyAccess: { guestTokenAccepted: false, origin: 'v2_account' },
    project: null,
    proposalHistory: [clientProposalView],
    stableUrl: `/commissions/${ids.commissionDated}`,
    status: 'Open',
    updatedAt: '2027-01-05T09:00:00Z',
    availableActions: {
      actionableProposalVersionId: ids.proposalVersionV2,
      canAcceptProposal: true,
      canDeclineProposal: true,
      canRequestChanges: true,
    },
  }
  assertValid('PrivateCommissionClientView', clientCommission)
  assert.deepEqual(findForbiddenKeys(clientCommission), [])

  assertInvalid(
    'PrivateCommissionClientView',
    { ...clientCommission, legacyAccess: { guestTokenAccepted: true, origin: 'v2_account' } },
    'guestTokenAccepted true rejected',
  )
  assertInvalid(
    'PrivateCommissionClientView',
    {
      ...clientCommission,
      availableActions: {
        actionableProposalVersionId: null,
        canAcceptProposal: true,
        canDeclineProposal: false,
        canRequestChanges: false,
      },
    },
    'inconsistent availableActions',
  )
  assertValid(
    'ClientAvailableActions',
    {
      actionableProposalVersionId: ids.proposalVersionV2,
      canAcceptProposal: false,
      canDeclineProposal: true,
      canRequestChanges: true,
    },
    'dated offer missing active hold allows decline and change request without accept',
  )
  const legacyClientProposalView = {
    agreementDates: null,
    expiresAt: '2026-12-25T09:00:00Z',
    ref: fixtures.legacyProposalVersionRefV1,
    sentAt: '2026-12-22T09:00:00Z',
    status: 'Accepted',
    terms: fixtures.legacyClientTermsV1,
  }
  assertValid('ClientProposalVersionView', legacyClientProposalView, 'legacy v1 proposal view')
  const legacyClientAgreement = {
    acceptedAt: '2026-12-23T09:00:00Z',
    agreementDates: null,
    agreementId: ids.agreementUndated,
    clientAccountId: ids.clientAccount,
    commissionId: ids.commissionLegacyCutover,
    proposalId: ids.legacyProposal,
    proposalVersionId: ids.legacyProposalVersionV1,
    terms: fixtures.legacyClientTermsV1,
    version: 1,
  }
  const legacyClientProject = {
    agreementDates: null,
    agreementId: ids.agreementUndated,
    commissionId: ids.commissionLegacyCutover,
    createdAt: '2026-12-23T09:00:00Z',
    currentTerms: fixtures.legacyClientTermsV1,
    includedRevisionCount: 1,
    milestones: fixtures.initialMilestonesUndated,
    projectId: ids.projectUndated,
    proposalVersion: fixtures.legacyProposalVersionRefV1,
    status: 'To Do',
    usedRevisions: 0,
  }
  const cutoverClientCommission = {
    activeView: 'client',
    agreement: legacyClientAgreement,
    clientAccountId: ids.clientAccount,
    commissionId: ids.commissionLegacyCutover,
    createdAt: '2026-12-20T09:00:00Z',
    files: [],
    latestProposalVersion: legacyClientProposalView,
    legacyAccess: { guestTokenAccepted: false, origin: 'v1_explicit_cutover' },
    project: legacyClientProject,
    proposalHistory: [legacyClientProposalView],
    stableUrl: `/commissions/${ids.commissionLegacyCutover}`,
    status: 'Agreed',
    updatedAt: '2026-12-23T09:00:00Z',
    availableActions: {
      actionableProposalVersionId: null,
      canAcceptProposal: false,
      canDeclineProposal: false,
      canRequestChanges: false,
    },
  }
  assertValid(
    'PrivateCommissionClientView',
    cutoverClientCommission,
    'cutover-bound client commission with preserved v1 history, agreement, and project',
  )
  assert.deepEqual(findForbiddenKeys(cutoverClientCommission), [])

  const legacyDesignerProposalView = {
    agreementDates: null,
    expiresAt: '2026-12-25T09:00:00Z',
    hold: null,
    ref: fixtures.legacyProposalVersionRefV1,
    sentAt: '2026-12-22T09:00:00Z',
    status: 'Accepted',
    terms: fixtures.legacyClientTermsV1,
  }
  assertValid(
    'DesignerProposalVersionView',
    legacyDesignerProposalView,
    'legacy v1 designer proposal view',
  )
  const isolatedProposalId = '30000000-0000-4000-8000-000000000504'
  const isolatedProposalVersionId = '30000000-0000-4000-8000-000000000606'
  const isolatedAgreementId = '30000000-0000-4000-8000-000000000803'
  const isolatedProjectId = '30000000-0000-4000-8000-000000000903'
  const isolatedProposalRef = {
    commissionId: ids.commissionLegacyIsolated,
    kind: 'ProposalVersion',
    proposalId: isolatedProposalId,
    proposalVersionId: isolatedProposalVersionId,
    version: 1,
  }
  const isolatedTerms = {
    ...fixtures.legacyClientTermsV1,
    commissionId: ids.commissionLegacyIsolated,
    proposalVersionId: isolatedProposalVersionId,
  }
  const isolatedDesignerProposalView = {
    agreementDates: null,
    expiresAt: '2026-12-25T09:00:00Z',
    hold: null,
    ref: isolatedProposalRef,
    sentAt: '2026-12-22T09:00:00Z',
    status: 'Accepted',
    terms: isolatedTerms,
  }
  const isolatedAgreement = {
    acceptedAt: '2026-12-23T09:00:00Z',
    agreementDates: null,
    agreementId: isolatedAgreementId,
    clientAccountId: null,
    commissionId: ids.commissionLegacyIsolated,
    convertedFromHoldId: null,
    proposalId: isolatedProposalId,
    proposalVersionId: isolatedProposalVersionId,
    terms: isolatedTerms,
    version: 1,
    workspaceId: ids.workspaceA,
  }
  const isolatedProject = {
    agreementDates: null,
    agreementId: isolatedAgreementId,
    clientAccountId: null,
    commissionId: ids.commissionLegacyIsolated,
    convertedFromHoldId: null,
    createdAt: '2026-12-23T09:00:00Z',
    currentTerms: isolatedTerms,
    includedRevisionCount: 1,
    milestones: fixtures.initialMilestonesUndated,
    projectId: isolatedProjectId,
    proposalVersion: isolatedProposalRef,
    status: 'To Do',
    usedRevisions: 0,
    workspaceId: ids.workspaceA,
  }
  const isolatedDesignerCommission = {
    activeView: 'designer',
    agreement: isolatedAgreement,
    clientAccountId: null,
    commissionId: ids.commissionLegacyIsolated,
    createdAt: '2026-12-20T09:00:00Z',
    files: [],
    hold: null,
    latestProposalVersion: isolatedDesignerProposalView,
    legacyAccess: { clientBound: false, guestTokenAccepted: false, origin: 'v1_isolated_legacy' },
    project: isolatedProject,
    proposalHistory: [isolatedDesignerProposalView],
    stableUrl: `/workspace/inbox/${ids.commissionLegacyIsolated}`,
    status: 'Agreed',
    updatedAt: '2026-12-23T09:00:00Z',
    workspaceId: ids.workspaceA,
  }
  assertValid(
    'PrivateCommissionDesignerView',
    isolatedDesignerCommission,
    'isolated legacy designer commission with unbound v1 agreement and project',
  )
  assert.equal(
    isolatedDesignerCommission.latestProposalVersion.ref.commissionId,
    ids.commissionLegacyIsolated,
  )
  assert.equal(
    isolatedDesignerCommission.latestProposalVersion.terms.commissionId,
    ids.commissionLegacyIsolated,
  )
  assert.equal(isolatedDesignerCommission.agreement.commissionId, ids.commissionLegacyIsolated)
  assert.equal(isolatedDesignerCommission.project.commissionId, ids.commissionLegacyIsolated)
  assert.equal(
    isolatedDesignerCommission.project.proposalVersion.commissionId,
    ids.commissionLegacyIsolated,
  )
  assertInvalid(
    'AgreementRecord',
    isolatedAgreement,
    'standard v2 AgreementRecord rejects unbound legacy clientAccountId',
  )
  assertInvalid(
    'ProjectIdentityBasis',
    isolatedProject,
    'standard v2 ProjectIdentityBasis rejects unbound legacy clientAccountId',
  )
  assertInvalid(
    'AgreementRecord',
    { ...isolatedAgreement, clientAccountId: ids.clientAccount },
    'standard v2 AgreementRecord rejects legacy terms',
  )
  assertInvalid(
    'ProjectIdentityBasis',
    { ...isolatedProject, clientAccountId: ids.clientAccount },
    'standard v2 ProjectIdentityBasis rejects legacy terms',
  )
  const longLegacyLabel = 'm'.repeat(201)
  const longLegacyMilestones = [{ ...fixtures.initialMilestonesUndated[0], label: longLegacyLabel }]
  const maxLegacyTerms = {
    ...isolatedTerms,
    includedRevisionCount: 1000,
    milestoneLabels: [longLegacyLabel],
  }
  assertValid(
    'LegacyProjectIdentityBasis',
    {
      ...isolatedProject,
      currentTerms: maxLegacyTerms,
      includedRevisionCount: 1000,
      milestones: longLegacyMilestones,
    },
    'legacy project preserves v1 includedRevisionCount > 999 and label > 200 chars',
  )
  assertValid(
    'LegacyProjectIdentityBasis',
    {
      ...isolatedProject,
      currentTerms: { ...isolatedTerms, includedRevisionCount: 2147483647 },
      includedRevisionCount: 2147483647,
    },
    'legacy project accepts max int32 includedRevisionCount',
  )
  assertInvalid(
    'LegacyProjectIdentityBasis',
    { ...isolatedProject, includedRevisionCount: 2147483648 },
    'legacy project rejects includedRevisionCount above int32 max',
  )
  assertInvalid(
    'LegacyProjectIdentityBasis',
    { ...isolatedProject, milestones: [{ ...fixtures.initialMilestonesUndated[0], label: '   ' }] },
    'legacy project rejects blank milestone label',
  )
  assertInvalid(
    'ProjectIdentityBasis',
    { ...validProjectUndated, includedRevisionCount: 1000 },
    'v2 project keeps includedRevisionCount max 999',
  )
  assertInvalid(
    'ProjectIdentityBasis',
    { ...validProjectUndated, milestones: longLegacyMilestones },
    'v2 project keeps milestone label maxLength 200',
  )
  assertValid(
    'ClientInitialProjectView',
    {
      ...legacyClientProject,
      includedRevisionCount: 1000,
      milestones: longLegacyMilestones,
      currentTerms: {
        ...fixtures.legacyClientTermsV1,
        includedRevisionCount: 1000,
        milestoneLabels: [longLegacyLabel],
      },
    },
    'cutover legacy ClientInitialProjectView preserves v1 revision count and milestone label',
  )
  assertInvalid(
    'ClientInitialProjectView',
    { ...validClientProjectDated, includedRevisionCount: 1000 },
    'v2 ClientInitialProjectView keeps includedRevisionCount max 999',
  )
  assertInvalid(
    'ClientInitialProjectView',
    { ...validClientProjectDated, milestones: longLegacyMilestones },
    'v2 ClientInitialProjectView keeps milestone label maxLength 200',
  )
})

test('PrivateFileMetadata, PrivateFileDownloadGrant, and Problem enforce security invariants', () => {
  assertValid('PrivateFileMetadata', fixtures.fileMetadataAttached)
  assertInvalid(
    'PrivateFileMetadata',
    { ...fixtures.fileMetadataAttached, storageKey: 'private/commissions/ref.png' },
    'leaked storageKey',
  )
  assertInvalid(
    'PrivateFileMetadata',
    { ...fixtures.fileMetadataAttached, claimToken: 'secret-claim-token' },
    'leaked claimToken',
  )

  const validGrant = {
    cacheControl: 'no-store',
    contentDisposition: 'attachment',
    contentType: fixtures.fileMetadataAttached.contentType,
    downloadUrl: 'https://storage.beresin.example/private/signed?X-Amz-Expires=300',
    expiresAt: '2027-01-06T09:05:00Z',
    fileId: fixtures.fileMetadataAttached.fileId,
    fileName: fixtures.fileMetadataAttached.fileName,
    sizeBytes: fixtures.fileMetadataAttached.sizeBytes,
  }
  assertValid('PrivateFileDownloadGrant', validGrant)
  assertInvalid(
    'PrivateFileDownloadGrant',
    { ...validGrant, downloadUrl: 'http://storage.beresin.example/private/signed' },
    'insecure http downloadUrl',
  )
  assertInvalid(
    'PrivateFileDownloadGrant',
    { ...validGrant, cacheControl: 'public, max-age=60' },
    'cacheable download grant',
  )
  assertInvalid(
    'PrivateFileDownloadGrant',
    { ...validGrant, contentDisposition: 'inline' },
    'inline download grant',
  )

  assertValid('Problem', {
    type: 'https://errors.beresin.example/problems/proposal_version_superseded',
    code: 'proposal_version_superseded',
    detail: 'This Proposal Version has been replaced and cannot be accepted.',
    status: 409,
    title: 'Conflict',
  })
  assertInvalid(
    'Problem',
    {
      type: 'https://errors.beresin.example/problems/bad',
      code: 'NotSnakeCase',
      status: 409,
      title: 'Conflict',
    },
    'invalid problem code casing',
  )
})

test('access, file authorization, role switching, legacy isolation, and decision rules match conformance cases', () => {
  assert.ok(conformance.accessAndDecisionCases.length >= 25)
  for (const entry of conformance.accessAndDecisionCases) {
    assert.deepEqual(evaluateCase(entry), entry.expect, `Failed case: ${entry.name}`)
  }
})

test('concurrent decision pairs serialize on Commission lock without duplicate Agreements or Projects', () => {
  for (const entry of conformance.concurrencyCases) {
    const result = runSerializedPair(entry.initialState, entry.operations)
    const expectedStatuses = entry.expectedStatuses ?? entry.expectedWinnerStatuses
    assert.deepEqual(result.statuses, expectedStatuses, `Status mismatch for ${entry.name}`)
    if (entry.expectedSecondCode) {
      assert.equal(
        result.codes[1],
        entry.expectedSecondCode,
        `Second code mismatch for ${entry.name}`,
      )
    }
    assert.equal(result.agreementCount, entry.expectedAgreementCount, entry.name)
    assert.equal(result.projectCount, entry.expectedProjectCount, entry.name)
    assert.equal(result.holdStatus, entry.expectedHoldStatus, entry.name)
  }
})
