import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

import { evaluatePricing } from '../../pricing/v2/reference-pricing.mjs'
import { createLexicalTermsEvaluator } from '../../service-authoring/v2/lexical.mjs'
import { computeIntakeStatus, createReferenceStorefront } from './reference-storefront.mjs'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete']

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

function resolveComponentRef(bundle, node) {
  if (!node?.$ref) return node
  const [, section, name] = node.$ref.match(/^#\/components\/([^/]+)\/([^/]+)$/) ?? []
  assert.ok(section && name, `Unsupported component ref: ${node.$ref}`)
  const target = bundle.components?.[section]?.[name]
  assert.ok(target, `Unresolved component ref: ${node.$ref}`)
  return target
}

function createBundleValidatorFactory(bundle, bundleId) {
  const ajv = new Ajv2020({ strict: false })
  addFormats(ajv)
  ajv.addSchema(bundle, bundleId)
  return name => {
    const validate = ajv.getSchema(`${bundleId}#/components/schemas/${name}`)
    assert.ok(validate, `Missing bundled schema ${bundleId}#${name}`)
    return validate
  }
}

const v2Bundle = loadBundledOpenApi('contracts/http/v2/openapi.yaml')
const v1Bundle = loadBundledOpenApi('contracts/http/v1/openapi.yaml')
const internalV2Bundle = loadBundledOpenApi('contracts/http/internal/v2/openapi.yaml')
const getV2Validator = createBundleValidatorFactory(v2Bundle, 'v2/openapi.json')

const lexicalTermsSchema = readJson('../../service-authoring/v2/schemas/lexical-terms.schema.json')
const serviceAuthoringSchema = readJson(
  '../../service-authoring/v2/schemas/service-authoring.schema.json',
)
const publicStorefrontSchema = readJson('./schemas/public-storefront.schema.json')
const conformance = readJson('./conformance-cases.json')

const standaloneAjv = new Ajv2020({ allErrors: true, strict: true })
addFormats(standaloneAjv)

const messagingSchemaDir = new URL('../../messaging/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(messagingSchemaDir) })) {
  const schema = readJson(file, messagingSchemaDir)
  standaloneAjv.addSchema(schema)
  standaloneAjv.addSchema(schema, `https://schemas.beresin.example/messaging/v2/schemas/${file}`)
}

const authoringSchemaDir = new URL('../../service-authoring/v2/schemas/', import.meta.url)
for (const file of globSync('*.schema.json', { cwd: fileURLToPath(authoringSchemaDir) })) {
  const schema = readJson(file, authoringSchemaDir)
  standaloneAjv.addSchema(schema)
  standaloneAjv.addSchema(
    schema,
    `https://schemas.beresin.example/service-authoring/v2/schemas/${file}`,
  )
}

standaloneAjv.addSchema(publicStorefrontSchema)

const validateLexicalDoc = standaloneAjv.getSchema(lexicalTermsSchema.$id)
assert.ok(validateLexicalDoc, 'Missing LexicalTermsDocument validator')

const { resolveLexicalDocument } = createLexicalTermsEvaluator({
  lexicalTermsSchema,
  validateLexicalDoc,
  problem: (status, code, pointer, detail) => ({
    ok: false,
    status,
    problem: {
      type: 'about:blank',
      code,
      status,
      title: code,
      ...(detail ? { detail } : {}),
      ...(pointer ? { errors: [{ message: detail ?? code, pointer }] } : {}),
    },
  }),
})

function getStorefrontValidator(defName) {
  const uri = `${publicStorefrontSchema.$id}#/$defs/${defName}`
  const validate = standaloneAjv.getSchema(uri)
  assert.ok(validate, `Missing standalone schema ${uri}`)
  return validate
}

function assertValidV2(schemaName, value, label = schemaName) {
  const validate = getV2Validator(schemaName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function assertValidStorefront(defName, value, label = defName) {
  const validate = getStorefrontValidator(defName)
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`)
}

function assertProblem(result, expectedStatus, expectedCode, expectedPointer) {
  assert.equal(result.ok, false)
  assert.equal(result.status, expectedStatus)
  assertValidV2('Problem', result.problem, `${expectedCode} problem`)
  assert.equal(result.problem.status, expectedStatus)
  assert.equal(result.problem.code, expectedCode)
  if (expectedPointer !== undefined) {
    assert.ok(Array.isArray(result.problem.errors) && result.problem.errors.length > 0)
    assert.equal(result.problem.errors[0].pointer, expectedPointer)
  }
}

function listOperations(bundle) {
  const operations = []
  for (const [path, pathItem] of Object.entries(bundle.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const op = pathItem?.[method]
      if (!op) continue
      let security = 'inherited'
      if (Array.isArray(op.security)) {
        if (op.security.length === 0) security = 'public'
        else security = Object.keys(op.security[0] ?? {})[0] ?? 'unknown'
      } else if (Array.isArray(bundle.security)) {
        security = Object.keys(bundle.security[0] ?? {})[0] ?? 'public'
      }
      operations.push({
        method,
        op,
        operationId: op.operationId,
        path,
        security,
        tags: op.tags ?? [],
      })
    }
  }
  return operations
}

function assertNoPublicLeaks(payload, label) {
  const forbiddenKeys = new Set(conformance.forbiddenPublicKeys)
  const seenKeys = new Set()
  const visit = node => {
    if (node === null || node === undefined) return
    if (typeof node === 'string') {
      assert.equal(node.includes('quote_only'), false, `${label} leaked quote_only value`)
      for (const secret of conformance.privateLeakStrings) {
        assert.equal(node.includes(secret), false, `${label} leaked private value: ${secret}`)
      }
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        seenKeys.add(key)
        assert.equal(forbiddenKeys.has(key), false, `${label} leaked forbidden key: ${key}`)
        visit(value)
      }
    }
  }
  visit(payload)
  return seenKeys
}

function makeEngine(overrides = {}) {
  return createReferenceStorefront({
    accounts: overrides.accounts ?? conformance.accounts,
    commissions: overrides.commissions ?? conformance.commissions,
    mediaUploads: overrides.mediaUploads ?? conformance.mediaUploads,
    nextId: overrides.nextId,
    proposalSnapshots: overrides.proposalSnapshots ?? conformance.proposalSnapshots,
    resolveLexicalDocument,
    services: overrides.services ?? conformance.services,
    validatePublicEstimateRequest: getV2Validator('PublicEstimateRequest'),
    workspaces: overrides.workspaces ?? conformance.workspaces,
  })
}

function makeNearLimitTermsDocument() {
  const paragraphs = Array.from({ length: 20 }, (_, i) => ({
    type: 'paragraph',
    blockId: `89000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    direction: 'ltr',
    format: '',
    indent: 0,
    version: 1,
    children:
      i === 19
        ? [
            {
              type: 'text',
              detail: 0,
              format: 0,
              mode: 'normal',
              style: '',
              text: 'a'.repeat(1994),
              version: 1,
            },
            { type: 'dynamic-field', field: 'publicDesignerName', version: 1 },
          ]
        : [
            {
              type: 'text',
              detail: 0,
              format: 0,
              mode: 'normal',
              style: '',
              text: 'a'.repeat(1994),
              version: 1,
            },
          ],
  }))
  return {
    editor: 'lexical',
    schemaVersion: 1,
    root: {
      type: 'root',
      children: paragraphs,
      direction: 'ltr',
      format: '',
      indent: 0,
      version: 1,
    },
  }
}

const nadiaCtx = {
  csrfValid: true,
  session: {
    accountId: '11000000-0000-4000-8000-000000000001',
    workspaceId: '10000000-0000-4000-8000-000000000001',
  },
}

const rivalCtx = {
  csrfValid: true,
  session: {
    accountId: '11000000-0000-4000-8000-000000000002',
    workspaceId: '10000000-0000-4000-8000-000000000002',
  },
}

const clientOnlyCtx = {
  csrfValid: true,
  session: {
    accountId: '11000000-0000-4000-8000-000000000003',
  },
}

const SERVICE_AVATAR_ID = '30000000-0000-4000-8000-000000000001'
const SERVICE_STICKER_DRAFT_ID = '30000000-0000-4000-8000-000000000002'
const SERVICE_BANNER_CLOSED_ID = '30000000-0000-4000-8000-000000000003'
const SERVICE_RIVAL_POSTER_ID = '30000000-0000-4000-8000-000000000004'

test('1. OpenAPI v2 publishes exactly the 9 PublicStorefront operations with no-store and per-operation problem codes', () => {
  const v2Ops = listOperations(v2Bundle)
  const storefrontOps = v2Ops
    .filter(entry => entry.tags.includes('PublicStorefront'))
    .map(({ method, operationId, path, security }) => ({ method, operationId, path, security }))

  assert.deepStrictEqual(
    storefrontOps.sort((a, b) => a.operationId.localeCompare(b.operationId)),
    [...conformance.publicStorefrontOperations].sort((a, b) =>
      a.operationId.localeCompare(b.operationId),
    ),
  )

  const directServiceReads = v2Ops.filter(
    entry =>
      entry.method === 'get' &&
      entry.path.startsWith('/public/designers/') &&
      entry.path.includes('/services/'),
  )
  assert.equal(directServiceReads.length, 1)
  assert.equal(directServiceReads[0].operationId, 'getPublicServiceDetail')
  assert.equal(directServiceReads[0].tags.includes('ServiceAuthoring'), true)
  assert.equal(directServiceReads[0].tags.includes('PublicStorefront'), true)

  const parallelDetailSchemas = Object.keys(v2Bundle.components.schemas).filter(
    name => name.includes('ServiceDetail') && name !== 'PublicServiceDetail',
  )
  assert.deepStrictEqual(parallelDetailSchemas, [])

  for (const expected of conformance.publicStorefrontOperations) {
    const found = v2Ops.find(entry => entry.operationId === expected.operationId)
    assert.ok(found, `Missing operation ${expected.operationId}`)
    assert.equal(found.method, expected.method)
    assert.equal(found.path, expected.path)
    assert.equal(found.security, expected.security)

    for (const [status, rawResponse] of Object.entries(found.op.responses ?? {})) {
      const response = resolveComponentRef(v2Bundle, rawResponse)
      const cacheControl = resolveComponentRef(v2Bundle, response.headers?.['Cache-Control'])
      assert.equal(
        cacheControl?.schema?.const,
        'no-store',
        `${expected.operationId} response ${status} must send Cache-Control: no-store`,
      )
    }
  }

  for (const { code, operations, status } of conformance.problemCodes) {
    for (const opId of operations) {
      const found = v2Ops.find(entry => entry.operationId === opId)
      assert.ok(found, `Missing operation ${opId} for problem code ${code}`)
      assert.ok(
        Object.hasOwn(found.op.responses ?? {}, String(status)),
        `${opId} must declare HTTP ${status} for ${code}`,
      )
      assert.equal(
        (found.op.description ?? '').includes(code),
        true,
        `${opId} description must document problem code ${code}`,
      )
    }
  }
})

test('2. Canonical Draft 2020-12 schema registers strictly, maintains deep parity, and overlays PublicServiceDetail', () => {
  assert.equal(publicStorefrontSchema.$schema, 'https://json-schema.org/draft/2020-12/schema')
  assert.deepStrictEqual(
    publicStorefrontSchema.$defs.Slug,
    v2Bundle.components.schemas.Slug,
    'Slug schema must match bundled OpenAPI verbatim with no description',
  )
  assert.equal(Object.hasOwn(publicStorefrontSchema.$defs.Slug, 'description'), false)

  assert.deepStrictEqual(
    v2Bundle.components.schemas.CatalogServiceName,
    v2Bundle.components.schemas.ServiceName,
  )
  assert.deepStrictEqual(
    v2Bundle.components.schemas.CatalogServiceSummaryText,
    v2Bundle.components.schemas.ServiceSummary,
  )
  const { description: _ignoredDesc, ...baseTurnaround } =
    v2Bundle.components.schemas.BaseTurnaroundWorkingDays
  assert.deepStrictEqual(v2Bundle.components.schemas.CatalogTurnaroundWorkingDays, baseTurnaround)
  assert.deepStrictEqual(
    publicStorefrontSchema.$defs.PublicEffectivePolicySummary.properties.offeredUsageRights,
    serviceAuthoringSchema.$defs.PublicEffectivePolicy.properties.offeredUsageRights,
  )

  for (const defName of Object.keys(publicStorefrontSchema.$defs)) {
    assert.ok(getStorefrontValidator(defName), `Failed to compile $defs/${defName}`)
  }

  const engine = makeEngine()
  const detail = engine.getPublicServiceDetail('demo-studio', 'ilustrasi-avatar')
  assert.equal(detail.ok, true)
  assertValidV2('PublicServiceDetail', detail.result, 'OpenAPI PublicServiceDetail')
  assertValidStorefront(
    'StorefrontPublicServiceDetailOverlay',
    detail.result,
    'StorefrontPublicServiceDetailOverlay',
  )

  for (const key of ['samples', 'slugResolution', 'intakeStatus', 'designerProfile']) {
    const missing = structuredClone(detail.result)
    delete missing[key]
    assert.equal(
      getStorefrontValidator('StorefrontPublicServiceDetailOverlay')(missing),
      false,
      `Overlay must require ${key}`,
    )
  }

  assert.ok(
    standaloneAjv.getSchema(`${serviceAuthoringSchema.$id}#/$defs/Money`),
    'service-authoring Money ref must resolve in strict validator',
  )
})

test('3. Explicit public Profile fields isolate owner vs anonymous projections with zero Account or private leaks', () => {
  const engine = makeEngine()

  const ownerRes = engine.getWorkspaceProfile(nadiaCtx)
  assert.equal(ownerRes.ok, true)
  assert.equal(ownerRes.status, 200)
  assertValidV2('OwnerWorkspaceProfile', ownerRes.result)
  assertValidStorefront('OwnerWorkspaceProfile', ownerRes.result)
  assert.equal(ownerRes.result.workspaceId, '10000000-0000-4000-8000-000000000001')
  assert.equal(ownerRes.result.publicDisplayName, 'Demo Studio')
  assert.equal(ownerRes.result.designerSlug, 'demo-studio')
  assert.deepStrictEqual(ownerRes.result.retiredSlugs, [])
  assert.equal(ownerRes.result.canonicalProfilePath, '/designers/demo-studio')

  const ownerJson = JSON.stringify(ownerRes.result)
  for (const secret of conformance.privateLeakStrings) {
    assert.equal(ownerJson.includes(secret), false, `Owner profile leaked ${secret}`)
  }

  const publicRes = engine.getPublicDesignerProfile('demo-studio')
  assert.equal(publicRes.ok, true)
  assert.equal(publicRes.status, 200)
  assertValidV2('PublicDesignerProfile', publicRes.result)
  assertValidStorefront('PublicDesignerProfile', publicRes.result)
  assertNoPublicLeaks(publicRes.result, 'PublicDesignerProfile')
  assert.equal(publicRes.result.publicDisplayName, 'Demo Studio')
  assert.equal(publicRes.result.slugResolution.destinationKind, 'designer_profile')
  assert.equal(publicRes.result.slugResolution.resolvedViaAlias, false)

  const listedSlugs = publicRes.result.services.map(service => service.serviceSlug).sort()
  assert.deepStrictEqual(listedSlugs, ['ilustrasi-avatar', 'ilustrasi-banner'])

  const detailRes = engine.getPublicServiceDetail('demo-studio', 'ilustrasi-avatar')
  assert.equal(detailRes.ok, true)
  assertValidV2('PublicServiceDetail', detailRes.result)
  assertNoPublicLeaks(detailRes.result, 'PublicServiceDetail')
})

test('4. Chained slug renames resolve single-hop, enforce global uniqueness, sync display name atomically, and keep history immutable', () => {
  const engine = makeEngine()
  const before = engine.inspectState()
  const beforeCommissions = before.commissions
  const beforeProposals = before.proposalSnapshots
  const beforeAvatarServiceRev1 = before.services.find(s => s.serviceId === SERVICE_AVATAR_ID)
    .revisions[1]

  const r1 = engine.updateWorkspaceProfile(nadiaCtx, {
    designerSlug: 'studio-nadia',
    expectedProfileRevision: 1,
  })
  assert.equal(r1.ok, true)
  assert.equal(r1.result.profileRevision, 2)
  assert.deepStrictEqual(
    r1.result.retiredSlugs.map(entry => entry.slug),
    ['demo-studio'],
  )
  assert.equal(
    engine.getWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID).result.serviceRevision,
    1,
  )

  const r2 = engine.updateWorkspaceProfile(nadiaCtx, {
    designerSlug: 'nadia-karya',
    expectedProfileRevision: 2,
  })
  assert.equal(r2.ok, true)
  assert.equal(r2.result.profileRevision, 3)

  for (const oldSlug of ['demo-studio', 'studio-nadia']) {
    const profileViaAlias = engine.getPublicDesignerProfile(oldSlug)
    assert.equal(profileViaAlias.ok, true)
    assertValidV2('PublicDesignerProfile', profileViaAlias.result)
    assert.deepStrictEqual(profileViaAlias.result.slugResolution, {
      canonicalDesignerSlug: 'nadia-karya',
      canonicalPath: '/designers/nadia-karya',
      destinationKind: 'designer_profile',
      requestedDesignerSlug: oldSlug,
      resolvedViaAlias: true,
    })

    const serviceViaAlias = engine.getPublicServiceDetail(oldSlug, 'ilustrasi-avatar')
    assert.equal(serviceViaAlias.ok, true)
    assertValidV2('PublicServiceDetail', serviceViaAlias.result)
    assert.equal(serviceViaAlias.result.serviceId, SERVICE_AVATAR_ID)
    assert.deepStrictEqual(serviceViaAlias.result.slugResolution, {
      canonicalDesignerSlug: 'nadia-karya',
      canonicalPath: conformance.posterQrPaths.canonicalServicePath,
      destinationKind: 'direct_service',
      requestedDesignerSlug: oldSlug,
      resolvedViaAlias: true,
    })
  }

  // Same-owner current-slug and reordered publicLinks no-ops preserve profileRevision and updatedAt.
  const noOpSlug = engine.updateWorkspaceProfile(nadiaCtx, {
    designerSlug: 'nadia-karya',
    expectedProfileRevision: 3,
  })
  assert.equal(noOpSlug.ok, true)
  assert.equal(noOpSlug.result.profileRevision, 3)
  assert.equal(noOpSlug.result.updatedAt, r2.result.updatedAt)

  const noOpLinks = engine.updateWorkspaceProfile(nadiaCtx, {
    expectedProfileRevision: 3,
    publicLinks: [
      {
        label: 'Instagram',
        linkId: '42000000-0000-4000-8000-000000000001',
        url: 'https://instagram.com/nadiakarya.example',
      },
    ],
  })
  assert.equal(noOpLinks.ok, true)
  assert.equal(noOpLinks.result.profileRevision, 3)
  assert.equal(noOpLinks.result.updatedAt, r2.result.updatedAt)

  // Cross-Workspace collisions fail on current AND retired slugs (even unpublished rival) with zero mutation.
  assertProblem(
    engine.updateWorkspaceProfile(rivalCtx, { designerSlug: 'nadia-karya' }),
    409,
    'designer_slug_conflict',
    '/designerSlug',
  )
  assertProblem(
    engine.updateWorkspaceProfile(rivalCtx, { designerSlug: 'demo-studio' }),
    409,
    'designer_slug_conflict',
    '/designerSlug',
  )
  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, {
      designerSlug: 'rival-studio',
      expectedProfileRevision: 3,
    }),
    409,
    'designer_slug_conflict',
    '/designerSlug',
  )
  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, {
      designerSlug: 'rival-old',
      expectedProfileRevision: 3,
    }),
    409,
    'designer_slug_conflict',
    '/designerSlug',
  )
  assert.equal(engine.getWorkspaceProfile(nadiaCtx).result.profileRevision, 3)
  assert.equal(engine.getWorkspaceProfile(rivalCtx).result.designerSlug, 'rival-studio')

  // Reclaim studio-nadia and promote nadia-karya back.
  const reclaim = engine.updateWorkspaceProfile(nadiaCtx, {
    designerSlug: 'studio-nadia',
    expectedProfileRevision: 3,
  })
  assert.deepStrictEqual(
    reclaim.result.retiredSlugs.map(entry => entry.slug),
    ['demo-studio', 'nadia-karya'],
  )
  engine.updateWorkspaceProfile(nadiaCtx, {
    designerSlug: 'nadia-karya',
    expectedProfileRevision: 4,
  })

  // Archive banner before updating publicDisplayName.
  engine.archiveWorkspaceService(nadiaCtx, SERVICE_BANNER_CLOSED_ID)
  const renameDisplay = engine.updateWorkspaceProfile(nadiaCtx, {
    expectedProfileRevision: 5,
    publicDisplayName: 'Nadia Karya',
  })
  assert.equal(renameDisplay.ok, true)
  assert.equal(renameDisplay.result.profileRevision, 6)

  const avatarDetail = engine.getPublicServiceDetail('demo-studio', 'ilustrasi-avatar')
  assert.equal(avatarDetail.result.serviceRevision, 2)
  assert.equal(avatarDetail.result.publicDesignerName, 'Nadia Karya')
  assert.equal(
    avatarDetail.result.effectivePolicy.resolvedTerms.renderedPlainText,
    'Karya dari Nadia Karya mencakup 2 putaran revisi.',
  )
  assert.equal(
    engine.getWorkspaceServiceStorefront(nadiaCtx, SERVICE_STICKER_DRAFT_ID).result.serviceRevision,
    2,
  )
  assert.equal(
    engine.getWorkspaceServiceStorefront(nadiaCtx, SERVICE_BANNER_CLOSED_ID).result.serviceRevision,
    1,
  )

  const after = engine.inspectState()
  const avatarServiceAfter = after.services.find(s => s.serviceId === SERVICE_AVATAR_ID)
  assert.deepStrictEqual(avatarServiceAfter.pricingBasis.effectivePolicyRef, {
    id: SERVICE_AVATAR_ID,
    kind: 'ServicePolicy',
    revision: 2,
  })
  assert.equal(avatarServiceAfter.revisions[1].publicDesignerName, 'Demo Studio')
  assert.deepStrictEqual(avatarServiceAfter.revisions[1], beforeAvatarServiceRev1)
  assert.deepStrictEqual(after.commissions, beforeCommissions)
  assert.deepStrictEqual(after.proposalSnapshots, beforeProposals)

  // Reverse sync from updateWorkspaceDefaultPolicy updates profileDisplayName, bumps profileRevision, and advances active Services.
  const reverseSync = engine.syncPublicDesignerNameFromDefaultPolicy(
    '10000000-0000-4000-8000-000000000001',
    'Studio Nadia Karya',
  )
  assert.equal(reverseSync.ok, true)
  assert.equal(reverseSync.result.profileRevision, 7)
  assert.equal(reverseSync.result.publicDisplayName, 'Studio Nadia Karya')
  assert.equal(
    engine.getPublicServiceDetail('nadia-karya', 'ilustrasi-avatar').result.publicDesignerName,
    'Studio Nadia Karya',
  )
  assert.equal(
    engine.getPublicServiceDetail('nadia-karya', 'ilustrasi-avatar').result.serviceRevision,
    3,
  )
  assert.equal(
    engine.getWorkspaceServiceStorefront(nadiaCtx, SERVICE_BANNER_CLOSED_ID).result.serviceRevision,
    1,
  )
})

test('4b. Multi-Service 40,000-code-point publicDisplayName overflow rolls back atomically with 422 invalid_terms_document', () => {
  const services = structuredClone(conformance.services)
  const nearLimitDoc = makeNearLimitTermsDocument()
  const target = services.find(s => s.serviceId === SERVICE_BANNER_CLOSED_ID)
  const resolvedInitial = resolveLexicalDocument(nearLimitDoc, {
    serviceRevision: 1,
    sourcePolicyRef: { id: target.serviceId, kind: 'ServicePolicy', revision: 1 },
    source: {
      baseEstimatedTurnaroundWorkingDays: target.pricingBasis.baseEstimatedTurnaroundWorkingDays,
      basePrice: target.pricingBasis.basePrice,
      includedRevisionCount: target.effectivePolicy.includedRevisionCount,
      publicDesignerName: 'Demo Studio',
      serviceName: target.name,
    },
  })
  assert.equal(resolvedInitial.error, undefined)
  target.effectivePolicy.termsDocument = nearLimitDoc
  target.effectivePolicy.resolvedTerms = resolvedInitial.value

  const engine = makeEngine({ services })
  const before = engine.inspectState()
  const longName = 'N'.repeat(120)

  const res = engine.updateWorkspaceProfile(nadiaCtx, {
    expectedProfileRevision: 1,
    publicDisplayName: longName,
  })
  assertProblem(res, 422, 'invalid_terms_document', '/termsDocument/root')
  assert.deepStrictEqual(engine.inspectState(), before)

  const reverseRes = engine.syncPublicDesignerNameFromDefaultPolicy(
    '10000000-0000-4000-8000-000000000001',
    longName,
  )
  assertProblem(reverseRes, 422, 'invalid_terms_document', '/termsDocument/root')
  assert.deepStrictEqual(engine.inspectState(), before)
})

test('4c. Profile and Service revision exhaustion preserves state and snapshots', () => {
  const maxRevision = Number.MAX_SAFE_INTEGER
  const workspaceId = nadiaCtx.session.workspaceId
  const workspaces = structuredClone(conformance.workspaces)
  workspaces.find(workspace => workspace.workspaceId === workspaceId).profileRevision =
    maxRevision - 1
  const services = structuredClone(conformance.services)
  const avatar = services.find(service => service.serviceId === SERVICE_AVATAR_ID)
  avatar.serviceRevision = maxRevision - 1
  avatar.pricingBasis.serviceRevision = maxRevision - 1
  avatar.pricingBasis.effectivePolicyRef.revision = maxRevision - 1
  avatar.effectivePolicy.effectivePolicyRef.revision = maxRevision - 1
  avatar.effectivePolicy.resolvedTerms.serviceRevision = maxRevision - 1
  avatar.effectivePolicy.resolvedTerms.sourcePolicyRef.revision = maxRevision - 1
  avatar.requestForm.serviceRevision = maxRevision - 1

  const engine = makeEngine({ services, workspaces })
  const avatarState = state =>
    state.services.find(service => service.serviceId === SERVICE_AVATAR_ID)
  const before = avatarState(engine.inspectState()).revisions[maxRevision - 1]
  const update = engine.updateWorkspaceProfile(nadiaCtx, { publicDisplayName: 'Nadia Studio' })
  assert.equal(update.ok, true)
  assert.equal(update.result.profileRevision, maxRevision)
  const atMax = engine.inspectState()
  assert.equal(avatarState(atMax).serviceRevision, maxRevision)
  assert.deepStrictEqual(avatarState(atMax).revisions[maxRevision - 1], before)

  assert.equal(
    engine.updateWorkspaceProfile(nadiaCtx, { publicDisplayName: 'Nadia Studio' }).ok,
    true,
  )
  assert.equal(engine.syncPublicDesignerNameFromDefaultPolicy(workspaceId, 'Nadia Studio').ok, true)
  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, { designerSlug: 'nadia-blocked' }),
    409,
    'revision_exhausted',
    '/profileRevision',
  )
  assertProblem(
    engine.syncPublicDesignerNameFromDefaultPolicy(workspaceId, 'Nadia Blocked'),
    409,
    'revision_exhausted',
    '/profileRevision',
  )
  assert.deepStrictEqual(engine.inspectState(), atMax)

  const blocked = makeEngine({
    services: atMax.services
      .toReversed()
      .map(service => ({ ...service, revisions: Object.values(service.revisions) })),
    nextId: () => assert.fail('A rejected cascade must not allocate IDs'),
  })
  const beforeCascade = blocked.inspectState()
  assertProblem(
    blocked.updateWorkspaceProfile(nadiaCtx, {
      designerSlug: 'nadia-blocked',
      publicDisplayName: 'Nadia Blocked',
      publicLinks: [{ label: 'Website', url: 'https://nadia.example' }],
    }),
    409,
    'revision_exhausted',
    '/serviceRevision',
  )
  assert.deepStrictEqual(blocked.inspectState(), beforeCascade)
  assertProblem(
    blocked.syncPublicDesignerNameFromDefaultPolicy(workspaceId, 'Nadia Blocked'),
    409,
    'revision_exhausted',
    '/serviceRevision',
  )
  assert.deepStrictEqual(blocked.inspectState(), beforeCascade)
  const storefront = blocked.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, {
    expectedServiceRevision: maxRevision,
    serviceIntakeOpen: false,
  })
  assert.equal(storefront.ok, true)
  assert.equal(storefront.result.serviceRevision, maxRevision)
  assert.deepStrictEqual(
    avatarState(blocked.inspectState()).revisions,
    avatarState(beforeCascade).revisions,
  )
})

test('5. Independent publication, Workspace Intake, Service Intake, and idempotent Archive lifecycle', () => {
  const engine = makeEngine()
  const before = engine.inspectState()

  for (const expected of conformance.intakeMatrix) {
    const computed = computeIntakeStatus(expected.workspaceIntakeOpen, expected.serviceIntakeOpen)
    assert.deepStrictEqual(computed, expected)
    assertValidV2('PublicIntakeStatus', computed)
    assertValidStorefront('PublicIntakeStatus', computed)
  }

  engine.updateWorkspaceProfile(nadiaCtx, {
    designerSlug: 'nadia-karya',
    expectedProfileRevision: 1,
  })

  const unpubProfile = engine.updateWorkspaceProfile(nadiaCtx, {
    expectedProfileRevision: 2,
    published: false,
  })
  assert.equal(unpubProfile.ok, true)
  assertProblem(engine.getPublicDesignerProfile('nadia-karya'), 404, 'not_found')
  assertProblem(engine.getPublicDesignerProfile('demo-studio'), 404, 'not_found')

  const directWhileUnpub = engine.getPublicServiceDetail('demo-studio', 'ilustrasi-avatar')
  assert.equal(directWhileUnpub.ok, true)
  assertValidV2('PublicServiceDetail', directWhileUnpub.result)
  assert.deepStrictEqual(directWhileUnpub.result.designerProfile, {
    avatar: null,
    designerSlug: 'nadia-karya',
    profilePath: null,
    profilePublished: false,
    publicDisplayName: 'Demo Studio',
  })

  assertProblem(engine.getPublicServiceDetail('nadia-karya', 'paket-stiker'), 404, 'not_found')
  assertProblem(engine.getPublicServiceDetail('demo-studio', 'paket-stiker'), 404, 'not_found')

  engine.updateWorkspaceProfile(nadiaCtx, {
    expectedProfileRevision: 3,
    published: true,
    workspaceIntakeOpen: false,
  })
  const closedCatalog = engine.getPublicDesignerProfile('nadia-karya')
  assert.deepStrictEqual(
    closedCatalog.result.services.find(s => s.serviceSlug === 'ilustrasi-avatar').intakeStatus,
    {
      serviceIntakeOpen: true,
      submissionAvailable: false,
      unavailableReason: 'workspace_intake_closed',
      workspaceIntakeOpen: false,
    },
  )
  assert.deepStrictEqual(
    closedCatalog.result.services.find(s => s.serviceSlug === 'ilustrasi-banner').intakeStatus,
    {
      serviceIntakeOpen: false,
      submissionAvailable: false,
      unavailableReason: 'both_intakes_closed',
      workspaceIntakeOpen: false,
    },
  )

  engine.updateWorkspaceProfile(nadiaCtx, {
    expectedProfileRevision: 4,
    workspaceIntakeOpen: true,
  })
  assert.deepStrictEqual(
    engine.getPublicServiceDetail('nadia-karya', 'ilustrasi-banner').result.intakeStatus,
    {
      serviceIntakeOpen: false,
      submissionAvailable: false,
      unavailableReason: 'service_intake_closed',
      workspaceIntakeOpen: true,
    },
  )

  const arch1 = engine.archiveWorkspaceService(nadiaCtx, SERVICE_AVATAR_ID)
  assert.equal(arch1.ok, true)
  assert.equal(arch1.status, 200)
  assertValidV2('OwnerServiceStorefrontState', arch1.result)
  assertValidStorefront('OwnerServiceStorefrontState', arch1.result)
  assert.equal(arch1.result.lifecycleState, 'archived')
  assert.equal(arch1.result.published, false)
  assert.equal(arch1.result.serviceIntakeOpen, true)
  assert.equal(arch1.result.intakeStatus, null)
  assert.equal(arch1.result.serviceRevision, 1)
  assert.ok(typeof arch1.result.archivedAt === 'string')

  const arch2 = engine.archiveWorkspaceService(nadiaCtx, SERVICE_AVATAR_ID)
  assert.equal(arch2.result.archivedAt, arch1.result.archivedAt)
  assert.equal(arch2.result.intakeStatus, null)

  assert.equal(
    engine
      .getPublicDesignerProfile('nadia-karya')
      .result.services.some(s => s.serviceId === SERVICE_AVATAR_ID),
    false,
  )
  assertProblem(engine.getPublicServiceDetail('nadia-karya', 'ilustrasi-avatar'), 404, 'not_found')
  assertProblem(engine.getPublicServiceDetail('demo-studio', 'ilustrasi-avatar'), 404, 'not_found')
  assertProblem(
    engine.calculatePublicEstimate('nadia-karya', 'ilustrasi-avatar', {
      answers: [],
      selections: [],
      serviceRevision: 1,
    }),
    404,
    'not_found',
  )
  assertProblem(
    engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, { published: true }),
    409,
    'service_archived',
  )
  assertProblem(
    engine.createWorkspaceServiceSampleUpload(nadiaCtx, SERVICE_AVATAR_ID, {
      contentType: 'image/png',
      fileName: 'late-sample.png',
      sizeBytes: 1024,
    }),
    409,
    'service_archived',
  )

  const after = engine.inspectState()
  assert.deepStrictEqual(after.commissions, before.commissions)
  assert.deepStrictEqual(after.proposalSnapshots, before.proposalSnapshots)
  assert.deepStrictEqual(
    after.services.find(s => s.serviceId === SERVICE_AVATAR_ID).revisions[1],
    before.services.find(s => s.serviceId === SERVICE_AVATAR_ID).revisions[1],
  )
})

test('6. Public media upload reservations, dot-segment rejection, altText preservation, Unicode filenames, duplicates, and cardinality', () => {
  const engine = makeEngine()

  const badProfileUploads = [
    [
      { contentType: 'application/pdf', fileName: 'doc.pdf', purpose: 'avatar', sizeBytes: 1024 },
      '/contentType',
    ],
    [
      {
        contentType: 'image/png',
        fileName: '../escape.png',
        purpose: 'portfolio',
        sizeBytes: 1024,
      },
      '/fileName',
    ],
    [
      {
        contentType: 'image/png',
        fileName: 'wrong.png',
        purpose: 'service_sample',
        sizeBytes: 1024,
      },
      '/purpose',
    ],
  ]
  for (const [body, pointer] of badProfileUploads) {
    assertProblem(
      engine.createWorkspaceProfileMediaUpload(nadiaCtx, body),
      422,
      'invalid_public_media',
      pointer,
    )
    assert.equal(getV2Validator('CreateWorkspaceProfileMediaUploadRequest')(body), false)
  }

  for (const badFileName of ['.', '..', ' . ', ' .. ']) {
    const sampleBody = { contentType: 'image/png', fileName: badFileName, sizeBytes: 1024 }
    const profileBody = { ...sampleBody, purpose: 'portfolio' }
    assertProblem(
      engine.createWorkspaceServiceSampleUpload(nadiaCtx, SERVICE_AVATAR_ID, sampleBody),
      422,
      'invalid_public_media',
      '/fileName',
    )
    assertProblem(
      engine.createWorkspaceProfileMediaUpload(nadiaCtx, profileBody),
      422,
      'invalid_public_media',
      '/fileName',
    )
    assert.equal(getStorefrontValidator('PublicImageFileName')(badFileName), false)
    assert.equal(getV2Validator('CreateWorkspaceServiceSampleUploadRequest')(sampleBody), false)
    assert.equal(getV2Validator('CreateWorkspaceProfileMediaUploadRequest')(profileBody), false)
  }

  const hugeBody = { contentType: 'image/webp', fileName: 'huge.webp', sizeBytes: 10_000_001 }
  assertProblem(
    engine.createWorkspaceServiceSampleUpload(nadiaCtx, SERVICE_AVATAR_ID, hugeBody),
    422,
    'invalid_public_media',
    '/sizeBytes',
  )
  assert.equal(getV2Validator('CreateWorkspaceServiceSampleUploadRequest')(hugeBody), false)

  // Valid 255-code-point Unicode filename produces a stable CDN URL well within PublicHttpsUrl.maxLength (512).
  const unicodeName = `${'😀'.repeat(251)}.png`
  const unicodeUpload = engine.createWorkspaceProfileMediaUpload(nadiaCtx, {
    contentType: 'image/png',
    fileName: unicodeName,
    purpose: 'portfolio',
    sizeBytes: 10_000_000,
  })
  assert.equal(unicodeUpload.ok, true)
  assert.equal(unicodeUpload.status, 201)
  assertValidV2('PresignedUpload', unicodeUpload.result)

  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, {
      portfolio: [{ caption: null, mediaId: unicodeUpload.result.fileId, title: 'Unicode Karya' }],
    }),
    422,
    'invalid_public_media',
    '/portfolio/0/mediaId',
  )
  assert.equal(engine.completeUpload(unicodeUpload.result.fileId).ok, true)
  const attachedUnicode = engine.updateWorkspaceProfile(nadiaCtx, {
    portfolio: [{ caption: null, mediaId: unicodeUpload.result.fileId, title: 'Unicode Karya' }],
  })
  assert.equal(attachedUnicode.ok, true)
  assertValidV2('OwnerWorkspaceProfile', attachedUnicode.result)
  assert.ok(attachedUnicode.result.portfolio[0].media.url.length <= 512)
  assertValidStorefront(
    'PublicDesignerProfile',
    engine.getPublicDesignerProfile('demo-studio').result,
  )

  // Omitted altText on re-attached avatar, portfolio item, and sample preserves existing altText; explicit null clears it.
  const keepAvatarAlt = engine.updateWorkspaceProfile(nadiaCtx, {
    avatar: { mediaId: '41000000-0000-4000-8000-000000000001' },
  })
  assert.equal(keepAvatarAlt.result.avatar.altText, 'Logo lingkaran Demo Studio')
  const clearAvatarAlt = engine.updateWorkspaceProfile(nadiaCtx, {
    avatar: { altText: null, mediaId: '41000000-0000-4000-8000-000000000001' },
  })
  assert.equal(clearAvatarAlt.result.avatar.altText, null)

  const setPortfolioAlt = engine.updateWorkspaceProfile(nadiaCtx, {
    portfolio: [
      {
        altText: 'Teks alternatif awal',
        caption: null,
        itemId: attachedUnicode.result.portfolio[0].itemId,
        mediaId: unicodeUpload.result.fileId,
        title: 'Unicode Karya',
      },
    ],
  })
  const keepPortfolioAlt = engine.updateWorkspaceProfile(nadiaCtx, {
    portfolio: [
      {
        caption: null,
        itemId: setPortfolioAlt.result.portfolio[0].itemId,
        mediaId: unicodeUpload.result.fileId,
        title: 'Unicode Karya',
      },
    ],
  })
  assert.equal(keepPortfolioAlt.result.portfolio[0].media.altText, 'Teks alternatif awal')
  const clearPortfolioAlt = engine.updateWorkspaceProfile(nadiaCtx, {
    portfolio: [
      {
        altText: null,
        caption: null,
        itemId: setPortfolioAlt.result.portfolio[0].itemId,
        mediaId: unicodeUpload.result.fileId,
        title: 'Unicode Karya',
      },
    ],
  })
  assert.equal(clearPortfolioAlt.result.portfolio[0].media.altText, null)

  const keepSampleAlt = engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, {
    samples: [{ sampleId: '41000000-0000-4000-8000-000000000004' }],
  })
  assert.equal(keepSampleAlt.result.samples[0].altText, 'Contoh avatar karakter gaya cat air')
  const clearSampleAlt = engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, {
    samples: [{ altText: null, sampleId: '41000000-0000-4000-8000-000000000004' }],
  })
  assert.equal(clearSampleAlt.result.samples[0].altText, null)

  // Private, foreign, and wrong-purpose media rejected.
  for (const [label, mediaId] of [
    ['brief attachment', '41000000-0000-4000-8000-000000000006'],
    ['work version', '41000000-0000-4000-8000-000000000008'],
    ['foreign workspace upload', '41000000-0000-4000-8000-000000000007'],
    ['wrong purpose', '41000000-0000-4000-8000-000000000001'],
  ]) {
    assertProblem(
      engine.updateWorkspaceProfile(nadiaCtx, {
        portfolio: [{ caption: null, mediaId, title: label }],
      }),
      422,
      'invalid_public_media',
      '/portfolio/0/mediaId',
    )
  }
  assertProblem(
    engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, {
      samples: [{ sampleId: '41000000-0000-4000-8000-000000000005' }],
    }),
    422,
    'invalid_public_media',
    '/samples/0/sampleId',
  )
  assertProblem(
    engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, {
      samples: [
        { sampleId: '41000000-0000-4000-8000-000000000004' },
        { sampleId: '41000000-0000-4000-8000-000000000004' },
      ],
    }),
    422,
    'invalid_public_media',
    '/samples/1/sampleId',
  )

  // Cardinality limits validated against BOTH evaluator and Ajv.
  const tooManyLinks = {
    publicLinks: Array.from({ length: 11 }, (_, i) => ({
      label: `Link ${i + 1}`,
      url: `https://example.com/${i + 1}`,
    })),
  }
  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, tooManyLinks),
    422,
    'invalid_profile_configuration',
    '/publicLinks',
  )
  assert.equal(getV2Validator('UpdateWorkspaceProfileRequest')(tooManyLinks), false)

  const tooManyPortfolio = {
    portfolio: Array.from({ length: 25 }, (_, i) => ({
      caption: null,
      mediaId: '41000000-0000-4000-8000-000000000002',
      title: `Item ${i + 1}`,
    })),
  }
  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, tooManyPortfolio),
    422,
    'invalid_profile_configuration',
    '/portfolio',
  )
  assert.equal(getV2Validator('UpdateWorkspaceProfileRequest')(tooManyPortfolio), false)

  const tooManySamples = {
    samples: Array.from({ length: 51 }, () => ({
      sampleId: '41000000-0000-4000-8000-000000000004',
    })),
  }
  assertProblem(
    engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, tooManySamples),
    422,
    'invalid_public_media',
    '/samples',
  )
  assert.equal(getV2Validator('UpdateWorkspaceServiceStorefrontRequest')(tooManySamples), false)
})

test('7. PublicServiceDetail pricing parity with authorized basis and direct return paths', () => {
  const engine = makeEngine()
  engine.updateWorkspaceProfile(nadiaCtx, {
    designerSlug: 'nadia-karya',
    expectedProfileRevision: 1,
  })

  const detail = engine.getPublicServiceDetail('demo-studio', 'ilustrasi-avatar')
  assert.equal(detail.ok, true)
  assertValidV2('PublicServiceDetail', detail.result)
  assert.equal(detail.result.samples.length, 1)
  assert.equal(detail.result.pricingBasis.basePrice.amount, 500000)
  assert.equal(detail.result.pricingBasis.baseEstimatedTurnaroundWorkingDays, 4)
  assert.equal(detail.result.effectivePolicy.includedRevisionCount, 2)
  assert.equal(detail.result.pricingBasis.addOnGroups.length, 1)
  assert.equal(detail.result.pricingBasis.addOnGroups[0].options.length, 1)

  const authorizedService = conformance.services.find(s => s.serviceId === SERVICE_AVATAR_ID)
  const estimateRequest = {
    selections: [],
    serviceRevision: 1,
    answers: [
      {
        type: 'choice',
        fieldId: '33000000-0000-4000-8000-000000000001',
        value: ['34000000-0000-4000-8000-000000000001'],
      },
    ],
  }

  const publicEstimate = engine.calculatePublicEstimate(
    'demo-studio',
    'ilustrasi-avatar',
    estimateRequest,
  )
  const authorizedQuote = evaluatePricing({
    basis: authorizedService.pricingBasis,
    boundServiceRevision: 1,
    calculationId: '70000000-0000-4000-8000-000000000001',
    commissionId: '50000000-0000-4000-8000-000000000001',
    currentCatalogRevision: 1,
    path: 'authorized_quote',
    request: estimateRequest,
  })

  assert.equal(publicEstimate.ok, true)
  assert.equal(authorizedQuote.ok, true)
  assert.deepStrictEqual(publicEstimate.result.totalAmount, { amount: 650000, currency: 'IDR' })
  assert.deepStrictEqual(publicEstimate.result.totalAmount, authorizedQuote.result.totalAmount)
  assert.equal(publicEstimate.result.estimatedTurnaroundWorkingDays, 5)
  assert.equal(
    publicEstimate.result.estimatedTurnaroundWorkingDays,
    authorizedQuote.result.estimatedTurnaroundWorkingDays,
  )

  assertProblem(
    engine.calculatePublicEstimate('demo-studio', 'ilustrasi-avatar', {
      answers: [],
      selections: [{ addOnId: '32000000-0000-4000-8000-000000000002', quantity: 1 }],
      serviceRevision: 1,
    }),
    422,
    'invalid_addon_selection',
  )

  const validateSafeReturn = getV2Validator('SafeReturnPath')
  const validateUnauthReturn = getV2Validator('UnauthenticatedReturnPath')
  for (const allowedPath of [
    conformance.posterQrPaths.originalServicePath,
    conformance.posterQrPaths.intermediateServicePath,
    conformance.posterQrPaths.canonicalServicePath,
    conformance.posterQrPaths.canonicalBriefPath,
    '/designers/demo-studio',
    '/designers/nadia-karya',
  ]) {
    assert.equal(validateSafeReturn(allowedPath), true, `SafeReturnPath must accept ${allowedPath}`)
    assert.equal(
      validateUnauthReturn(allowedPath),
      true,
      `UnauthenticatedReturnPath must accept ${allowedPath}`,
    )
  }

  for (const rejectedPath of [
    'https://evil.example/steal',
    '//evil.example',
    'javascript:alert(1)',
  ]) {
    assert.equal(validateSafeReturn(rejectedPath), false)
    assert.equal(validateUnauthReturn(rejectedPath), false)
  }
  assert.equal(validateUnauthReturn('/workspace/settings'), false)
  assert.equal(validateSafeReturn('/workspace/settings'), true)
})

test('7b. Public estimate rejects malformed requests before pricing', () => {
  const engine = makeEngine()
  const selection = { addOnId: '32000000-0000-4000-8000-000000000001', quantity: 1 }
  for (const request of [
    { answers: [], selections: [] },
    { selections: [], serviceRevision: 1 },
    { answers: [], serviceRevision: 1 },
    { answers: [], selections: [], serviceRevision: 1, unexpected: true },
    { answers: [], selections: [selection, { ...selection }], serviceRevision: 1 },
  ]) {
    assertProblem(
      engine.calculatePublicEstimate('demo-studio', 'ilustrasi-avatar', request),
      400,
      'invalid_request',
    )
  }
})

test('7c. Unknown field pointers escape top-level and nested segments', () => {
  const engine = makeEngine()
  const extra = { 'meta~1/key': true }
  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, extra),
    400,
    'invalid_request',
    '/meta~01~1key',
  )
  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, {
      publicLinks: [{ label: 'Website', url: 'https://nadia.example', ...extra }],
    }),
    400,
    'invalid_request',
    '/publicLinks/0/meta~01~1key',
  )
})

test('8. Auth, CSRF, optimistic concurrency, malformed patches, unsafe URLs, and Unicode code-point bounds', () => {
  const engine = makeEngine()
  const sampleUploadPayload = { contentType: 'image/png', fileName: 'ok.png', sizeBytes: 1024 }
  const profileUploadPayload = { ...sampleUploadPayload, purpose: 'avatar' }

  // 401/403/404 across profile, upload, and storefront endpoints.
  assertProblem(engine.getWorkspaceProfile({ session: null }), 401, 'unauthorized')
  assertProblem(
    engine.createWorkspaceProfileMediaUpload({ session: null }, profileUploadPayload),
    401,
    'unauthorized',
  )
  assertProblem(
    engine.getWorkspaceServiceStorefront({ session: null }, SERVICE_AVATAR_ID),
    401,
    'unauthorized',
  )
  assertProblem(
    engine.updateWorkspaceServiceStorefront({ session: null }, SERVICE_AVATAR_ID, {
      published: false,
    }),
    401,
    'unauthorized',
  )
  assertProblem(
    engine.createWorkspaceServiceSampleUpload(
      { session: null },
      SERVICE_AVATAR_ID,
      sampleUploadPayload,
    ),
    401,
    'unauthorized',
  )
  assertProblem(
    engine.archiveWorkspaceService({ session: null }, SERVICE_AVATAR_ID),
    401,
    'unauthorized',
  )

  assertProblem(
    engine.updateWorkspaceProfile({ ...nadiaCtx, csrfValid: false }, { published: false }),
    403,
    'forbidden',
  )
  assertProblem(
    engine.createWorkspaceProfileMediaUpload(
      { ...nadiaCtx, csrfValid: false },
      profileUploadPayload,
    ),
    403,
    'forbidden',
  )
  assertProblem(
    engine.updateWorkspaceServiceStorefront({ ...nadiaCtx, csrfValid: false }, SERVICE_AVATAR_ID, {
      published: false,
    }),
    403,
    'forbidden',
  )
  assertProblem(
    engine.createWorkspaceServiceSampleUpload(
      { ...nadiaCtx, csrfValid: false },
      SERVICE_AVATAR_ID,
      sampleUploadPayload,
    ),
    403,
    'forbidden',
  )
  assertProblem(
    engine.archiveWorkspaceService({ ...nadiaCtx, csrfValid: false }, SERVICE_AVATAR_ID),
    403,
    'forbidden',
  )
  assertProblem(
    engine.getWorkspaceProfile({
      session: {
        accountId: '11000000-0000-4000-8000-000000000001',
        workspaceId: '10000000-0000-4000-8000-000000000002',
      },
    }),
    403,
    'forbidden',
  )

  assertProblem(engine.getWorkspaceProfile(clientOnlyCtx), 404, 'not_found')
  assertProblem(
    engine.createWorkspaceProfileMediaUpload(clientOnlyCtx, profileUploadPayload),
    404,
    'not_found',
  )
  assertProblem(
    engine.getWorkspaceServiceStorefront(nadiaCtx, SERVICE_RIVAL_POSTER_ID),
    404,
    'not_found',
  )
  assertProblem(
    engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_RIVAL_POSTER_ID, {
      published: false,
    }),
    404,
    'not_found',
  )
  assertProblem(
    engine.createWorkspaceServiceSampleUpload(
      nadiaCtx,
      SERVICE_RIVAL_POSTER_ID,
      sampleUploadPayload,
    ),
    404,
    'not_found',
  )
  assertProblem(engine.archiveWorkspaceService(nadiaCtx, SERVICE_RIVAL_POSTER_ID), 404, 'not_found')

  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, {
      expectedProfileRevision: 99,
      published: false,
    }),
    409,
    'profile_revision_conflict',
    '/expectedProfileRevision',
  )
  assertProblem(
    engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, {
      expectedServiceRevision: 99,
      serviceIntakeOpen: false,
    }),
    409,
    'service_revision_conflict',
    '/expectedServiceRevision',
  )

  for (const [label, body, expectedPointer] of [
    ['empty profile patch', {}, '/'],
    ['revision-only profile patch', { expectedProfileRevision: 1 }, '/'],
    [
      'read-only workspaceId',
      { workspaceId: '10000000-0000-4000-8000-000000000001' },
      '/workspaceId',
    ],
    ['read-only retiredSlugs', { retiredSlugs: [] }, '/retiredSlugs'],
    ['non-nullable published null', { published: null }, '/published'],
    ['non-nullable publicDisplayName null', { publicDisplayName: null }, '/publicDisplayName'],
  ]) {
    assertProblem(
      engine.updateWorkspaceProfile(nadiaCtx, body),
      400,
      'invalid_request',
      expectedPointer,
    )
    assert.equal(
      getV2Validator('UpdateWorkspaceProfileRequest')(body),
      false,
      `Schema must reject ${label}`,
    )
  }

  for (const [label, body, expectedPointer] of [
    ['empty service storefront patch', {}, '/'],
    ['revision-only service storefront patch', { expectedServiceRevision: 1 }, '/'],
    ['non-nullable serviceIntakeOpen null', { serviceIntakeOpen: null }, '/serviceIntakeOpen'],
    ['unknown key', { archivedAt: null }, '/archivedAt'],
  ]) {
    assertProblem(
      engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, body),
      400,
      'invalid_request',
      expectedPointer,
    )
    assert.equal(
      getV2Validator('UpdateWorkspaceServiceStorefrontRequest')(body),
      false,
      `Schema must reject ${label}`,
    )
  }

  for (const url of conformance.unsafePublicUrls) {
    const patch = { publicLinks: [{ label: 'Bad', url }] }
    assertProblem(
      engine.updateWorkspaceProfile(nadiaCtx, patch),
      422,
      'invalid_profile_configuration',
      '/publicLinks/0/url',
    )
    assert.equal(getStorefrontValidator('PublicHttpsUrl')(url), false, `Schema must reject ${url}`)
    assert.equal(getV2Validator('UpdateWorkspaceProfileRequest')(patch), false)
  }
  assertProblem(
    engine.updateWorkspaceProfile(nadiaCtx, { publicDisplayName: '   ' }),
    422,
    'invalid_profile_configuration',
    '/publicDisplayName',
  )

  const emoji = '😀'
  const validMaxPatch = {
    biography: emoji.repeat(2000),
    publicDisplayName: emoji.repeat(120),
    publicLinks: [{ label: emoji.repeat(80), url: 'https://example.com' }],
    avatar: {
      altText: emoji.repeat(200),
      mediaId: '41000000-0000-4000-8000-000000000001',
    },
    portfolio: [
      {
        altText: emoji.repeat(200),
        caption: emoji.repeat(500),
        mediaId: '41000000-0000-4000-8000-000000000002',
        title: emoji.repeat(120),
      },
    ],
  }
  assert.equal(engine.updateWorkspaceProfile(nadiaCtx, validMaxPatch).ok, true)
  assertValidV2('UpdateWorkspaceProfileRequest', validMaxPatch)

  for (const [patch, pointer, defName, badVal] of [
    [
      { publicDisplayName: emoji.repeat(121) },
      '/publicDisplayName',
      'PublicDisplayName',
      emoji.repeat(121),
    ],
    [
      { biography: emoji.repeat(2001) },
      '/biography',
      'NullablePublicBiography',
      emoji.repeat(2001),
    ],
    [
      { publicLinks: [{ label: emoji.repeat(81), url: 'https://example.com' }] },
      '/publicLinks/0/label',
      'PublicLinkLabel',
      emoji.repeat(81),
    ],
    [
      { avatar: { altText: emoji.repeat(201), mediaId: '41000000-0000-4000-8000-000000000001' } },
      '/avatar/altText',
      'NullablePublicAltText',
      emoji.repeat(201),
    ],
    [
      {
        portfolio: [
          {
            caption: emoji.repeat(501),
            mediaId: '41000000-0000-4000-8000-000000000002',
            title: emoji.repeat(120),
          },
        ],
      },
      '/portfolio/0/caption',
      'NullablePortfolioCaption',
      emoji.repeat(501),
    ],
  ]) {
    assertProblem(
      engine.updateWorkspaceProfile(nadiaCtx, patch),
      422,
      'invalid_profile_configuration',
      pointer,
    )
    assert.equal(getStorefrontValidator(defName)(badVal), false)
    assert.equal(getV2Validator('UpdateWorkspaceProfileRequest')(patch), false)
  }
})

test('9. Preserved pre-#138 HTTP v2, HTTP v1 public catalog, and HTTP internal v2 contracts remain intact', () => {
  const v2Ops = listOperations(v2Bundle)
  for (const baseline of conformance.preservedBaselines.httpV2Pre138) {
    const match = v2Ops.find(entry => entry.operationId === baseline.operationId)
    assert.ok(match, `Pre-#138 HTTP v2 operation missing: ${baseline.operationId}`)
    assert.equal(match.method, baseline.method, `${baseline.operationId} method changed`)
    assert.equal(match.path, baseline.path, `${baseline.operationId} path changed`)
    assert.equal(match.security, baseline.security, `${baseline.operationId} security changed`)
  }
  assert.equal(
    isDeepStrictEqual(
      v2Bundle.components.schemas.PublicServiceDetail.required,
      conformance.preservedBaselines.httpV2PublicServiceDetailRequired,
    ),
    true,
    'PublicServiceDetail required 12 keys must remain unchanged',
  )
  assert.equal(v2Bundle.components.schemas.PublicServiceDetail.additionalProperties, false)

  const v1Ops = listOperations(v1Bundle)
  for (const baseline of conformance.preservedBaselines.httpV1PublicCatalog) {
    const match = v1Ops.find(entry => entry.operationId === baseline.operationId)
    assert.ok(match, `HTTP v1 public catalog operation missing: ${baseline.operationId}`)
    assert.equal(match.method, baseline.method)
    assert.equal(match.path, baseline.path)
    assert.equal(match.security, baseline.security)
  }

  const internalOps = listOperations(internalV2Bundle)
  assert.equal(internalOps.length, conformance.preservedBaselines.httpInternalV2.length)
  for (const baseline of conformance.preservedBaselines.httpInternalV2) {
    const match = internalOps.find(entry => entry.operationId === baseline.operationId)
    assert.ok(match, `HTTP internal v2 operation missing: ${baseline.operationId}`)
    assert.equal(match.method, baseline.method)
    assert.equal(match.path, baseline.path)
    assert.equal(match.security, baseline.security)
  }
})

test('10. Generated Profile collection IDs avoid existing, supplied, and newly allocated IDs', () => {
  const [existing, supplied, first, second] = [1, 2, 3, 4].map(
    value => `91000000-0000-4000-8000-${String(value).padStart(12, '0')}`,
  )
  const workspaces = structuredClone(conformance.workspaces)
  const workspace = workspaces.find(entry => entry.workspaceId === nadiaCtx.session.workspaceId)
  workspace.publicLinks[0].linkId = existing
  workspace.portfolio[0].itemId = existing
  const mediaId = workspace.portfolio[0].media.mediaId
  const upload = conformance.mediaUploads.find(entry => entry.mediaId === mediaId)
  const extraUploads = [
    { ...upload, mediaId: '41000000-0000-4000-8000-000000000011' },
    { ...upload, mediaId: '41000000-0000-4000-8000-000000000012' },
  ]
  const mediaUploads = [...conformance.mediaUploads, ...extraUploads]
  const variants = [
    {
      field: 'publicLinks',
      idKey: 'linkId',
      entries: [
        { label: 'First', url: 'https://first.example' },
        { label: 'Second', url: 'https://second.example' },
        { label: 'Supplied', linkId: supplied, url: 'https://supplied.example' },
      ],
    },
    {
      field: 'portfolio',
      idKey: 'itemId',
      entries: [upload, ...extraUploads].map((entry, index) => ({
        caption: null,
        mediaId: entry.mediaId,
        title: `Portfolio ${index}`,
        ...(index === 2 ? { itemId: supplied } : {}),
      })),
    },
  ]

  for (const { field, idKey, entries } of variants) {
    const candidates = [existing, supplied, first, first, second].values()
    const engine = makeEngine({
      mediaUploads,
      workspaces,
      nextId: () => {
        const candidate = candidates.next()
        assert.equal(candidate.done, false)
        return candidate.value
      },
    })
    const update = engine.updateWorkspaceProfile(nadiaCtx, { [field]: entries })
    assert.equal(update.ok, true)
    assert.deepStrictEqual(
      update.result[field].map(entry => entry[idKey]),
      [first, second, supplied],
    )
  }
})

test('11. Optional publicLocation and publicTimezone support all combinations, independent edits, clearing, validation, and privacy isolation', () => {
  const fields = ['publicLocation', 'publicTimezone']
  const fixtures = conformance.publicLocationTimezone
  const longFreeForm = `📍 ${'Bandung / Remote '.repeat(150)}`

  const makePrivateEngine = (workspacePatch = {}) => {
    const accounts = structuredClone(conformance.accounts)
    const nadiaAccount = accounts.find(entry => entry.accountId === nadiaCtx.session.accountId)
    Object.assign(nadiaAccount, structuredClone(fixtures.privateAccountFields))

    const workspaces = structuredClone(conformance.workspaces)
    const nadiaWorkspace = workspaces.find(
      entry => entry.workspaceId === nadiaCtx.session.workspaceId,
    )
    for (const field of fields) delete nadiaWorkspace[field]
    Object.assign(nadiaWorkspace, structuredClone(fixtures.privateWorkspaceFields), workspacePatch)

    return makeEngine({ accounts, workspaces })
  }

  const assertNoPrivateProfileValues = (payload, label) => {
    const json = JSON.stringify(payload)
    for (const secret of [
      ...conformance.privateLeakStrings,
      fixtures.privateAccountFields.accountTimezone,
      fixtures.privateWorkspaceFields.schedulingBasis.timeZone,
    ]) {
      assert.equal(json.includes(secret), false, `${label} leaked private value: ${secret}`)
    }
    for (const key of [
      ...Object.keys(fixtures.privateAccountFields),
      ...Object.keys(fixtures.privateWorkspaceFields),
      'timeZone',
      'workingHours',
      'calendarExceptions',
      'capacitySoftLimit',
      'workloadItems',
    ]) {
      assert.equal(json.includes(`"${key}"`), false, `${label} leaked private key: ${key}`)
    }
  }

  const assertProjectedFields = (profile, expected, label) => {
    for (const field of fields) {
      if (Object.hasOwn(expected, field)) {
        assert.equal(Object.hasOwn(profile, field), true, `${label} must include ${field}`)
        assert.equal(profile[field], expected[field], `${label} mismatch for ${field}`)
      } else {
        assert.equal(Object.hasOwn(profile, field), false, `${label} must omit ${field}`)
      }
    }
  }

  const assertBothProjections = (targetEngine, expected, label) => {
    const owner = targetEngine.getWorkspaceProfile(nadiaCtx)
    assert.equal(owner.ok, true, `${label} owner`)
    assertValidV2('OwnerWorkspaceProfile', owner.result)
    assertValidStorefront('OwnerWorkspaceProfile', owner.result)
    assertProjectedFields(owner.result, expected, `${label} owner`)
    assertNoPrivateProfileValues(owner.result, `${label} owner`)

    const pub = targetEngine.getPublicDesignerProfile('demo-studio')
    assert.equal(pub.ok, true, `${label} public`)
    assertValidV2('PublicDesignerProfile', pub.result)
    assertValidStorefront('PublicDesignerProfile', pub.result)
    assertProjectedFields(pub.result, expected, `${label} public`)
    assertNoPublicLeaks(pub.result, `${label} public`)
    assertNoPrivateProfileValues(pub.result, `${label} public`)
  }

  // All four combinations plus seeded nulls, privacy/non-inference, and PublicServiceDetail isolation.
  const combos = [
    ...fixtures.combinations,
    {
      name: 'seeded_nulls',
      expected: {},
      workspace: { publicLocation: null, publicTimezone: null },
    },
  ]
  for (const combo of combos) {
    const comboEngine = makePrivateEngine(combo.workspace)
    assertBothProjections(comboEngine, combo.expected, combo.name)

    const detail = comboEngine.getPublicServiceDetail('demo-studio', 'ilustrasi-avatar')
    assert.equal(detail.ok, true)
    assertValidV2('PublicServiceDetail', detail.result)
    assertNoPublicLeaks(detail.result, `${combo.name} service detail`)
    assertNoPrivateProfileValues(detail.result, `${combo.name} service detail`)
    for (const field of fields) {
      assert.equal(Object.hasOwn(detail.result, field), false)
      assert.equal(Object.hasOwn(detail.result.designerProfile, field), false)
    }
  }

  // Independent edits (omission preserves), free-form length, no-ops, clears, and no schedule mutation.
  const engine = makePrivateEngine()
  const before = engine.inspectState()
  const beforeWs = before.workspaces.find(w => w.workspaceId === nadiaCtx.session.workspaceId)

  const steps = [
    [
      'set location only',
      { expectedProfileRevision: 1, publicLocation: 'Bandung, Indonesia / Remote' },
      { publicLocation: 'Bandung, Indonesia / Remote' },
      2,
    ],
    [
      'set timezone only',
      { expectedProfileRevision: 2, publicTimezone: 'WIB (UTC+7)' },
      { publicLocation: 'Bandung, Indonesia / Remote', publicTimezone: 'WIB (UTC+7)' },
      3,
    ],
    [
      'update location to long free-form string',
      { expectedProfileRevision: 3, publicLocation: longFreeForm },
      { publicLocation: longFreeForm, publicTimezone: 'WIB (UTC+7)' },
      4,
    ],
    [
      'repeat same values (no-op)',
      { expectedProfileRevision: 4, publicLocation: longFreeForm, publicTimezone: 'WIB (UTC+7)' },
      { publicLocation: longFreeForm, publicTimezone: 'WIB (UTC+7)' },
      4,
    ],
    [
      'clear location only',
      { expectedProfileRevision: 4, publicLocation: null },
      { publicTimezone: 'WIB (UTC+7)' },
      5,
    ],
    [
      'repeat clear location (no-op)',
      { expectedProfileRevision: 5, publicLocation: null },
      { publicTimezone: 'WIB (UTC+7)' },
      5,
    ],
    ['clear timezone', { expectedProfileRevision: 5, publicTimezone: null }, {}, 6],
  ]
  let lastRevision = 1
  let lastUpdatedAt = null
  for (const [label, patch, expected, expectedRev] of steps) {
    const res = engine.updateWorkspaceProfile(nadiaCtx, patch)
    assert.equal(res.ok, true, label)
    assert.equal(res.result.profileRevision, expectedRev, label)
    if (expectedRev === lastRevision) assert.equal(res.result.updatedAt, lastUpdatedAt, label)
    assertValidV2('OwnerWorkspaceProfile', res.result)
    assertProjectedFields(res.result, expected, `${label} patch`)
    assertBothProjections(engine, expected, label)
    lastRevision = res.result.profileRevision
    lastUpdatedAt = res.result.updatedAt
  }

  const after = engine.inspectState()
  const afterWs = after.workspaces.find(w => w.workspaceId === nadiaCtx.session.workspaceId)
  assert.deepStrictEqual(after.accounts, before.accounts)
  assert.deepStrictEqual(after.commissions, before.commissions)
  assert.deepStrictEqual(after.proposalSnapshots, before.proposalSnapshots)
  assert.deepStrictEqual(after.services, before.services)
  assert.equal(afterWs.privateLocation, beforeWs.privateLocation)
  assert.deepStrictEqual(afterWs.schedulingBasis, beforeWs.schedulingBasis)

  // Simultaneous set + clear transitions cleanly.
  const swapEngine = makePrivateEngine({ publicLocation: 'Bandung, Indonesia' })
  const swapped = swapEngine.updateWorkspaceProfile(nadiaCtx, {
    expectedProfileRevision: 1,
    publicLocation: null,
    publicTimezone: 'UTC+8 (Flexible)',
  })
  assert.equal(swapped.ok, true)
  assertProjectedFields(swapped.result, { publicTimezone: 'UTC+8 (Flexible)' }, 'swap patch')
  assertBothProjections(swapEngine, { publicTimezone: 'UTC+8 (Flexible)' }, 'swap')

  // Invalid values fail in evaluator and schemas with zero state mutation.
  const invalidEngine = makePrivateEngine({
    publicLocation: 'Bandung, Indonesia',
    publicTimezone: 'WIB (UTC+7)',
  })
  const invalidBefore = invalidEngine.inspectState()
  const validOwner = invalidEngine.getWorkspaceProfile(nadiaCtx).result
  const validPublic = invalidEngine.getPublicDesignerProfile('demo-studio').result
  for (const field of fields) {
    for (const { value, status, code } of fixtures.invalidValues) {
      const patch = { [field]: value }
      assertProblem(
        invalidEngine.updateWorkspaceProfile(nadiaCtx, patch),
        status,
        code,
        `/${field}`,
      )
      assert.equal(getV2Validator('UpdateWorkspaceProfileRequest')(patch), false)
      assert.equal(
        getV2Validator('OwnerWorkspaceProfile')({ ...validOwner, [field]: value }),
        false,
      )
      assert.equal(
        getV2Validator('PublicDesignerProfile')({ ...validPublic, [field]: value }),
        false,
      )
    }
    assertProblem(
      invalidEngine.updateWorkspaceProfile(nadiaCtx, { [field]: undefined }),
      400,
      'invalid_request',
      `/${field}`,
    )
    assert.equal(getV2Validator('OwnerWorkspaceProfile')({ ...validOwner, [field]: null }), false)
    assert.equal(getV2Validator('PublicDesignerProfile')({ ...validPublic, [field]: null }), false)
  }
  assert.deepStrictEqual(invalidEngine.inspectState(), invalidBefore)
})

test('12. Generated media upload IDs avoid seeded uploads without overwriting them', () => {
  const seededAvatarId = '41000000-0000-4000-8000-000000000001'
  const seededSampleId = '41000000-0000-4000-8000-000000000004'
  const freshProfileMediaId = '92000000-0000-4000-8000-000000000001'
  const freshSampleId = '92000000-0000-4000-8000-000000000002'
  const candidates = [seededAvatarId, freshProfileMediaId, seededSampleId, freshSampleId].values()

  const engine = makeEngine({
    nextId: () => {
      const next = candidates.next()
      assert.equal(next.done, false)
      return next.value
    },
  })

  const profileUpload = engine.createWorkspaceProfileMediaUpload(nadiaCtx, {
    contentType: 'image/webp',
    fileName: 'new-portfolio.webp',
    purpose: 'portfolio',
    sizeBytes: 512,
  })
  assert.equal(profileUpload.ok, true)
  assert.equal(profileUpload.status, 201)
  assert.equal(profileUpload.result.fileId, freshProfileMediaId)
  assert.equal(engine.completeUpload(freshProfileMediaId).ok, true)

  const updatedProfile = engine.updateWorkspaceProfile(nadiaCtx, {
    avatar: { mediaId: seededAvatarId },
    portfolio: [{ caption: null, mediaId: freshProfileMediaId, title: 'Fresh Portfolio' }],
  })
  assert.equal(updatedProfile.ok, true)
  assert.equal(updatedProfile.result.avatar.fileName, 'studio-avatar.png')
  assert.equal(updatedProfile.result.avatar.contentType, 'image/png')
  assert.equal(updatedProfile.result.avatar.sizeBytes, 245760)
  assert.equal(updatedProfile.result.portfolio[0].media.mediaId, freshProfileMediaId)
  assert.equal(updatedProfile.result.portfolio[0].media.fileName, 'new-portfolio.webp')

  const sampleUpload = engine.createWorkspaceServiceSampleUpload(nadiaCtx, SERVICE_AVATAR_ID, {
    contentType: 'image/jpeg',
    fileName: 'new-sample.jpg',
    sizeBytes: 768,
  })
  assert.equal(sampleUpload.ok, true)
  assert.equal(sampleUpload.status, 201)
  assert.equal(sampleUpload.result.fileId, freshSampleId)
  assert.equal(engine.completeUpload(freshSampleId).ok, true)

  const updatedService = engine.updateWorkspaceServiceStorefront(nadiaCtx, SERVICE_AVATAR_ID, {
    samples: [{ sampleId: seededSampleId }, { sampleId: freshSampleId }],
  })
  assert.equal(updatedService.ok, true)
  assert.equal(updatedService.result.samples[0].sampleId, seededSampleId)
  assert.equal(updatedService.result.samples[0].fileName, 'avatar-sample-1.png')
  assert.equal(updatedService.result.samples[0].contentType, 'image/png')
  assert.equal(updatedService.result.samples[0].sizeBytes, 420000)
  assert.equal(updatedService.result.samples[1].sampleId, freshSampleId)
  assert.equal(updatedService.result.samples[1].fileName, 'new-sample.jpg')
})
