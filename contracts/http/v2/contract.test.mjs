import addFormats from 'ajv-formats'
import Ajv2020 from 'ajv/dist/2020.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- The contract check runs directly on Node.js.
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const redocly = fileURLToPath(import.meta.resolve('@redocly/cli/bin/cli.js'))

function loadBundledHttpV2Contract() {
  return JSON.parse(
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
        '--component-renaming-conflicts-severity=error',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ),
  )
}

function resolveRef(bundle, node) {
  if (!node?.$ref) return node
  const [, section, name] = node.$ref.match(/^#\/components\/([^/]+)\/([^/]+)$/) ?? []
  assert.ok(section && name, `Unsupported component ref: ${node.$ref}`)
  const target = bundle.components?.[section]?.[name]
  assert.ok(target, `Unresolved component ref: ${node.$ref}`)
  return target
}

function createValidators(bundle) {
  const bundleId = 'v2/openapi.json'
  const ajv = new Ajv2020({ strict: false })
  addFormats(ajv)
  ajv.addSchema(bundle, bundleId)
  return name => {
    const validate = ajv.getSchema(`${bundleId}#/components/schemas/${name}`)
    assert.ok(validate, `Missing bundled schema ${name}`)
    return validate
  }
}

function assertProblemResponse(bundle, responseRef, expectedRef, expectedSchemaRef, label) {
  assert.equal(responseRef?.$ref, expectedRef, `${label}: unexpected response ref`)
  const resolved = resolveRef(bundle, responseRef)
  assert.equal(
    resolved?.content?.['application/problem+json']?.schema?.$ref,
    expectedSchemaRef,
    `${label}: unexpected problem schema ref`,
  )
  const cacheControl = resolveRef(bundle, resolved?.headers?.['Cache-Control'])
  assert.equal(cacheControl?.required, true, `${label}: Cache-Control must be required`)
  assert.equal(cacheControl?.schema?.const, 'no-store', `${label}: Cache-Control must be no-store`)
  assert.equal(
    'Set-Cookie' in (resolved?.headers ?? {}),
    false,
    `${label}: must not send Set-Cookie`,
  )
}

const bundle = loadBundledHttpV2Contract()
const examples = JSON.parse(readFileSync(new URL('./examples.json', import.meta.url), 'utf8'))
const getValidator = createValidators(bundle)

test('registerPasswordAccount documents cross-origin precedence, default-off 503 registration_disabled, no-store headers, and preserved enabled outcomes', () => {
  const op = bundle.paths?.['/accounts']?.post
  assert.ok(op, 'HTTP v2 contract must publish POST /api/v2/accounts')
  assert.equal(op.operationId, 'registerPasswordAccount')
  assert.deepEqual(op.tags, ['Identity'])
  assert.deepEqual(op.security, [])
  assert.equal(
    op.requestBody?.content?.['application/json']?.schema?.$ref,
    '#/components/schemas/PasswordRegistrationRequest',
  )

  const description = op.description ?? ''
  const crossOriginIndex = description.indexOf('403 cross_origin_forbidden')
  const disabledIndex = description.indexOf('registration_disabled')
  const conflictIndex = description.indexOf('409 registration_conflict')
  assert.ok(crossOriginIndex >= 0, 'description must specify 403 cross_origin_forbidden')
  assert.ok(disabledIndex > crossOriginIndex, 'cross-origin check must precede disabled gate')
  assert.ok(conflictIndex > disabledIndex, 'disabled gate must precede 409 registration_conflict')

  const created = resolveRef(bundle, op.responses?.['201'])
  assert.equal(
    created?.content?.['application/json']?.schema?.$ref,
    '#/components/schemas/AccountAuthResult',
  )
  assert.equal(created?.headers?.['Cache-Control']?.$ref, '#/components/headers/NoStore')
  assert.equal(
    created?.headers?.['Set-Cookie']?.$ref,
    '#/components/headers/SetAccountSessionCookie',
  )

  assertProblemResponse(
    bundle,
    op.responses?.['403'],
    '#/components/responses/Forbidden',
    '#/components/schemas/Problem',
    'POST /api/v2/accounts 403',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['409'],
    '#/components/responses/Conflict',
    '#/components/schemas/Problem',
    'POST /api/v2/accounts 409',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['503'],
    '#/components/responses/RegistrationUnavailable',
    '#/components/schemas/RegistrationUnavailableProblem',
    'POST /api/v2/accounts 503',
  )
})

test('shared Unavailable 503 response remains unchanged for unrelated HTTP v2 operations', () => {
  const sharedUnavailable = bundle.components?.responses?.Unavailable
  assert.ok(sharedUnavailable, 'components.responses.Unavailable must remain published')
  assert.equal(
    sharedUnavailable.content?.['application/problem+json']?.schema?.$ref,
    '#/components/schemas/Problem',
  )
  const sharedCacheControl = resolveRef(bundle, sharedUnavailable.headers?.['Cache-Control'])
  assert.equal(sharedCacheControl?.required, true)
  assert.equal(sharedCacheControl?.schema?.const, 'no-store')
  assert.equal('Set-Cookie' in (sharedUnavailable.headers ?? {}), false)

  const inlineUnavailablePaths = new Set([
    'POST /auth/google/callback',
    'POST /session/link-method/intents/{intentId}/proofs/google/callback',
  ])
  const httpMethods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']
  let sharedUnavailableCount = 0
  let inlineUnavailableCount = 0
  for (const [pathKey, pathItem] of Object.entries(bundle.paths ?? {})) {
    for (const method of httpMethods) {
      const op = pathItem[method]
      if (!op?.responses?.['503']) continue
      if (pathKey === '/accounts' && method === 'post') continue
      const key = `${method.toUpperCase()} ${pathKey}`
      const response = op.responses['503']
      if (inlineUnavailablePaths.has(key)) {
        inlineUnavailableCount += 1
        assert.equal(
          response.content?.['application/problem+json']?.schema?.$ref,
          '#/components/schemas/Problem',
          `${key} must keep using Problem`,
        )
        assert.equal(
          response.headers?.['Cache-Control']?.$ref,
          '#/components/headers/NoStore',
          `${key} must keep requiring Cache-Control: no-store`,
        )
        assert.equal(
          response.headers?.['Set-Cookie']?.$ref,
          '#/components/headers/OptionalClearOAuthTransactionCookie',
          `${key} must keep OptionalClearOAuthTransactionCookie`,
        )
        continue
      }
      sharedUnavailableCount += 1
      assert.equal(
        response.$ref,
        '#/components/responses/Unavailable',
        `${key} must keep referencing Unavailable`,
      )
    }
  }
  assert.equal(inlineUnavailableCount, 2, 'expected both Google callback inline 503 responses')
  assert.ok(sharedUnavailableCount > 0, 'expected unrelated shared Unavailable 503 operations')

  const validateProblem = getValidator('Problem')
  const validateRegistrationUnavailable = getValidator('RegistrationUnavailableProblem')
  const validAvailabilityExamples = examples.filter(
    entry =>
      entry.valid &&
      entry.schema === 'RegistrationUnavailableProblem' &&
      entry.value?.code !== 'registration_disabled',
  )
  assert.ok(
    validAvailabilityExamples.length >= 2,
    'expected preserved 503 availability examples for POST /api/v2/accounts',
  )
  for (const { name, value } of validAvailabilityExamples) {
    assert.equal(validateProblem(value), true, `${name}: must remain valid in Problem`)
    assert.equal(
      validateRegistrationUnavailable(value),
      true,
      `${name}: must remain valid in RegistrationUnavailableProblem`,
    )
  }
})

test('disabled password registration examples align across Problem schemas and reject enumeration or conflict misclassification', () => {
  const validateDisabled = getValidator('RegistrationDisabledProblem')
  const validateUnavailable = getValidator('RegistrationUnavailableProblem')
  const validateProblem = getValidator('Problem')

  const validDisabledExamples = examples.filter(
    entry => entry.valid && entry.schema === 'RegistrationDisabledProblem',
  )
  assert.ok(
    validDisabledExamples.length >= 2,
    'expected valid RegistrationDisabledProblem examples',
  )

  for (const { name, value } of validDisabledExamples) {
    assert.equal(
      validateUnavailable(value),
      true,
      `${name}: must match RegistrationUnavailableProblem`,
    )
    assert.equal(validateProblem(value), true, `${name}: must match shared Problem`)
  }

  const invalidDisabledExamples = examples.filter(
    entry => !entry.valid && entry.schema === 'RegistrationDisabledProblem',
  )
  assert.ok(
    invalidDisabledExamples.length >= 10,
    'expected rejected RegistrationDisabledProblem examples',
  )
  for (const { name, value } of invalidDisabledExamples) {
    if (value?.status === 503 && value?.code === 'service_unavailable') {
      assert.equal(
        validateUnavailable(value),
        true,
        `${name}: unrelated 503 service_unavailable must stay allowed by RegistrationUnavailableProblem`,
      )
      continue
    }
    assert.equal(
      validateUnavailable(value),
      false,
      `${name}: must also be rejected by RegistrationUnavailableProblem`,
    )
  }

  const crossOriginExample = examples.find(
    entry =>
      entry.valid && entry.schema === 'Problem' && entry.value?.code === 'cross_origin_forbidden',
  )
  assert.ok(crossOriginExample, 'expected preserved 403 cross_origin_forbidden example')
  assert.equal(crossOriginExample.value.status, 403)
  assert.equal(validateDisabled(crossOriginExample.value), false)
  assert.equal(validateUnavailable(crossOriginExample.value), false)

  const conflictExample = examples.find(
    entry =>
      entry.valid && entry.schema === 'Problem' && entry.value?.code === 'registration_conflict',
  )
  assert.ok(conflictExample, 'expected preserved 409 registration_conflict example')
  assert.equal(conflictExample.value.status, 409)
  assert.equal(validateDisabled(conflictExample.value), false)
  assert.equal(validateUnavailable(conflictExample.value), false)
})

test('submitBrief publishes 422 missing_required_field and invalid_field_answer with no-store headers and preserved request/response contracts', () => {
  const routePath = '/public/designers/{designerSlug}/services/{serviceSlug}/briefs'
  const op = bundle.paths?.[routePath]?.post
  assert.ok(op, `HTTP v2 contract must publish POST ${routePath}`)
  assert.equal(op.operationId, 'submitBrief')
  assert.deepEqual(op.tags, ['Intake'])
  assert.equal(
    op.requestBody?.content?.['application/json']?.schema?.$ref,
    '#/components/schemas/BriefSubmission',
  )

  const idempotencyParam = op.parameters
    ?.map(param => resolveRef(bundle, param))
    .find(param => param.name === 'Idempotency-Key')
  assert.equal(idempotencyParam?.in, 'header')
  assert.equal(idempotencyParam?.required, true)
  assert.equal(idempotencyParam?.schema?.$ref, '#/components/schemas/IdempotencyKey')

  const description = op.description ?? ''
  assert.ok(description.includes('400 invalid_request'), 'must preserve 400 invalid_request')
  assert.ok(
    description.includes('422 missing_required_field'),
    'must document 422 missing_required_field',
  )
  assert.ok(
    description.includes('omits `errors`'),
    'must require omitting errors for missing_required_field',
  )
  assert.ok(
    description.includes('422 invalid_field_answer'),
    'must document 422 invalid_field_answer',
  )
  assert.ok(
    description.includes('/answers/<index>'),
    'must document /answers/<index> pointer convention',
  )
  assert.ok(
    description.includes('attachment_claim_expired') &&
      description.includes('invalid_attachment_claim'),
    'must preserve attachment claim error semantics',
  )
  assert.ok(
    description.includes('409 service_changed') &&
      description.includes('409 intake_closed') &&
      description.includes('409 idempotency_key_conflict'),
    'must preserve conflict semantics',
  )

  const created = resolveRef(bundle, op.responses?.['201'])
  assert.equal(
    created?.content?.['application/json']?.schema?.$ref,
    '#/components/schemas/BriefReceipt',
  )
  assert.equal(created?.headers?.['Cache-Control']?.$ref, '#/components/headers/NoStore')

  assertProblemResponse(
    bundle,
    op.responses?.['400'],
    '#/components/responses/BadRequest',
    '#/components/schemas/Problem',
    'submitBrief 400',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['401'],
    '#/components/responses/Unauthorized',
    '#/components/schemas/Problem',
    'submitBrief 401',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['403'],
    '#/components/responses/Forbidden',
    '#/components/schemas/Problem',
    'submitBrief 403',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['404'],
    '#/components/responses/NotFound',
    '#/components/schemas/Problem',
    'submitBrief 404',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['409'],
    '#/components/responses/Conflict',
    '#/components/schemas/Problem',
    'submitBrief 409',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['422'],
    '#/components/responses/BriefSubmissionUnprocessable',
    '#/components/schemas/BriefSubmissionUnprocessableProblem',
    'submitBrief 422',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['429'],
    '#/components/responses/TooManyRequests',
    '#/components/schemas/Problem',
    'submitBrief 429',
  )
  assertProblemResponse(
    bundle,
    op.responses?.['503'],
    '#/components/responses/Unavailable',
    '#/components/schemas/Problem',
    'submitBrief 503',
  )
})

test('shared Unprocessable 422 response remains unchanged for unrelated HTTP v2 operations', () => {
  const sharedUnprocessable = bundle.components?.responses?.Unprocessable
  assert.ok(sharedUnprocessable, 'components.responses.Unprocessable must remain published')
  assert.equal(
    sharedUnprocessable.content?.['application/problem+json']?.schema?.$ref,
    '#/components/schemas/Problem',
  )
  const sharedCacheControl = resolveRef(bundle, sharedUnprocessable.headers?.['Cache-Control'])
  assert.equal(sharedCacheControl?.required, true)
  assert.equal(sharedCacheControl?.schema?.const, 'no-store')
  assert.equal('Set-Cookie' in (sharedUnprocessable.headers ?? {}), false)

  const httpMethods = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']
  let sharedCount = 0
  for (const [pathKey, pathItem] of Object.entries(bundle.paths ?? {})) {
    for (const method of httpMethods) {
      const op = pathItem[method]
      if (!op?.responses?.['422']) continue
      if (op.operationId === 'submitBrief') continue
      sharedCount += 1
      assert.equal(
        op.responses['422'].$ref,
        '#/components/responses/Unprocessable',
        `${method.toUpperCase()} ${pathKey} must keep referencing Unprocessable`,
      )
    }
  }
  assert.ok(sharedCount > 0, 'expected unrelated operations using Unprocessable')
})

test('Brief validation Problem examples align across BriefMissingRequiredFieldProblem, BriefInvalidFieldAnswerProblem, BriefSubmissionUnprocessableProblem, and shared Problem', () => {
  const validateMissing = getValidator('BriefMissingRequiredFieldProblem')
  const validateInvalidAnswer = getValidator('BriefInvalidFieldAnswerProblem')
  const validateSubmissionUnprocessable = getValidator('BriefSubmissionUnprocessableProblem')
  const validateProblem = getValidator('Problem')

  const validMissingExamples = examples.filter(
    entry => entry.valid && entry.schema === 'BriefMissingRequiredFieldProblem',
  )
  assert.ok(
    validMissingExamples.length >= 2,
    'expected valid BriefMissingRequiredFieldProblem examples',
  )
  for (const { name, value } of validMissingExamples) {
    assert.equal('errors' in value, false, `${name}: must omit errors`)
    assert.equal(validateSubmissionUnprocessable(value), true, `${name}: must match union`)
    assert.equal(validateProblem(value), true, `${name}: must match shared Problem`)
    assert.equal(
      validateInvalidAnswer(value),
      false,
      `${name}: must not match BriefInvalidFieldAnswerProblem`,
    )
  }

  const validAnswerExamples = examples.filter(
    entry => entry.valid && entry.schema === 'BriefInvalidFieldAnswerProblem',
  )
  assert.ok(
    validAnswerExamples.length >= 7,
    'expected valid BriefInvalidFieldAnswerProblem examples',
  )
  for (const { name, value } of validAnswerExamples) {
    assert.equal(validateSubmissionUnprocessable(value), true, `${name}: must match union`)
    assert.equal(validateProblem(value), true, `${name}: must match shared Problem`)
    assert.equal(
      validateMissing(value),
      false,
      `${name}: must not match BriefMissingRequiredFieldProblem`,
    )
  }

  function assertRejectedAgainstUnion(schemaName, targetCode, otherCode, minCount) {
    const entries = examples.filter(entry => !entry.valid && entry.schema === schemaName)
    assert.ok(entries.length >= minCount, `expected rejected ${schemaName} examples`)
    for (const { name, value } of entries) {
      if (value?.code === targetCode) {
        assert.equal(
          validateSubmissionUnprocessable(value),
          false,
          `${name}: must also be rejected by BriefSubmissionUnprocessableProblem`,
        )
      } else if (value?.status === 422 && value?.code !== otherCode) {
        assert.equal(
          validateSubmissionUnprocessable(value),
          true,
          `${name}: preserved 422 code must stay valid under BriefSubmissionUnprocessableProblem`,
        )
      }
    }
  }

  assertRejectedAgainstUnion(
    'BriefMissingRequiredFieldProblem',
    'missing_required_field',
    'invalid_field_answer',
    13,
  )
  assertRejectedAgainstUnion(
    'BriefInvalidFieldAnswerProblem',
    'invalid_field_answer',
    'missing_required_field',
    18,
  )

  const preserved422Examples = examples.filter(
    entry =>
      entry.valid &&
      entry.schema === 'BriefSubmissionUnprocessableProblem' &&
      entry.value?.code !== 'missing_required_field' &&
      entry.value?.code !== 'invalid_field_answer',
  )
  assert.ok(preserved422Examples.length >= 5, 'expected preserved 422 submitBrief examples')
  for (const { name, value } of preserved422Examples) {
    assert.equal(validateProblem(value), true, `${name}: must match shared Problem`)
    assert.equal(
      validateMissing(value),
      false,
      `${name}: must not match BriefMissingRequiredFieldProblem`,
    )
    assert.equal(
      validateInvalidAnswer(value),
      false,
      `${name}: must not match BriefInvalidFieldAnswerProblem`,
    )
  }
})

test('WorkspaceSetup operations enforce session scope, CSRF, idempotency, no-store, no Set-Cookie, and shared error responses', () => {
  const expectedOps = [
    {
      conflictRef: null,
      has422: false,
      idempotent: false,
      method: 'get',
      mutating: false,
      operationId: 'getWorkspaceSetup',
      path: '/workspace/setup',
    },
    {
      conflictRef: '#/components/responses/Conflict',
      has422: false,
      idempotent: true,
      method: 'post',
      mutating: true,
      operationId: 'startWorkspaceSetup',
      path: '/workspace/setup',
    },
    {
      conflictRef: '#/components/responses/WorkspaceSetupConflict',
      has422: true,
      idempotent: false,
      method: 'patch',
      mutating: true,
      operationId: 'updateWorkspaceSetup',
      path: '/workspace/setup',
    },
    {
      conflictRef: '#/components/responses/WorkspaceSetupConflict',
      has422: true,
      idempotent: true,
      method: 'post',
      mutating: true,
      operationId: 'completeWorkspaceSetup',
      path: '/workspace/setup/complete',
    },
  ]

  assert.ok(
    bundle.tags?.some(tag => tag.name === 'WorkspaceSetup'),
    'expected WorkspaceSetup tag in public HTTP v2 OpenAPI',
  )

  for (const spec of expectedOps) {
    const op = bundle.paths?.[spec.path]?.[spec.method]
    assert.ok(op, `missing ${spec.method.toUpperCase()} ${spec.path}`)
    assert.equal(op.operationId, spec.operationId)
    assert.deepEqual(op.tags, ['WorkspaceSetup'])
    assert.deepEqual(op.security, [{ accountSession: [] }])

    const params = [...(bundle.paths[spec.path].parameters ?? []), ...(op.parameters ?? [])]
    for (const rawParam of params) {
      const param = resolveRef(bundle, rawParam)
      assert.notEqual(
        param.in,
        'path',
        `${spec.operationId} must stay session-scoped with no path ID parameter`,
      )
      assert.equal(
        ['accountId', 'workspaceId', 'serviceId'].includes(param.name),
        false,
        `${spec.operationId} must not accept caller-selected ${param.name}`,
      )
    }

    if (spec.idempotent) {
      assert.ok(
        op.parameters?.some(param => param.$ref === '#/components/parameters/IdempotencyKey'),
        `${spec.operationId} must require shared IdempotencyKey header`,
      )
    }

    if (spec.mutating) {
      assert.match(
        op.description,
        /cross-site request forgery.*first/i,
        `${spec.operationId} must check CSRF/same-origin first`,
      )
      assert.match(op.description, /403 cross_origin_forbidden/)
    }

    assert.ok(
      op.responses?.['503']?.$ref === '#/components/responses/Unavailable',
      `${spec.operationId} must reuse shared Unavailable 503 response`,
    )
    if (spec.has422) {
      assert.equal(
        op.responses?.['422']?.$ref,
        '#/components/responses/Unprocessable',
        `${spec.operationId} must reuse shared Unprocessable 422 response`,
      )
    }
    if (spec.conflictRef) {
      assert.equal(
        op.responses?.['409']?.$ref,
        spec.conflictRef,
        `${spec.operationId} must reference ${spec.conflictRef} on 409`,
      )
    }

    for (const [status, rawResponse] of Object.entries(op.responses ?? {})) {
      const response = resolveRef(bundle, rawResponse)
      const cacheControl = resolveRef(bundle, response.headers?.['Cache-Control'])
      assert.equal(
        cacheControl?.required,
        true,
        `${spec.operationId} response ${status} must require Cache-Control`,
      )
      assert.equal(
        cacheControl?.schema?.const,
        'no-store',
        `${spec.operationId} response ${status} must send Cache-Control: no-store`,
      )
      assert.equal(
        'Set-Cookie' in (response.headers ?? {}),
        false,
        `${spec.operationId} response ${status} must not set or alter cookies`,
      )
    }
  }

  assert.equal(
    bundle.paths['/workspace/setup'].get.responses['404'],
    undefined,
    'getWorkspaceSetup returns 200 not_started for Clients without a Workspace instead of 404',
  )
  assert.equal(
    bundle.paths['/workspace/setup'].patch.responses['404']?.$ref,
    '#/components/responses/NotFound',
  )
  assert.equal(
    bundle.paths['/workspace/setup/complete'].post.responses['404']?.$ref,
    '#/components/responses/NotFound',
  )
})

test('WorkspaceSetup schemas align directly with M03, M04, M07, and approved Setup B steps', () => {
  const schemas = bundle.components.schemas

  assert.deepEqual(schemas.WorkspaceSetupStep.enum, [
    'identity',
    'working_hours',
    'capacity',
    'first_service',
    'review',
  ])

  // M04 alignment: first-Service draft mirrors CreateWorkspaceServiceRequest minus serviceIntakeOpen
  const createServiceFields = Object.keys(schemas.CreateWorkspaceServiceRequest.properties)
    .filter(field => field !== 'serviceIntakeOpen')
    .sort()
  const draftFields = Object.keys(schemas.WorkspaceSetupFirstServiceDraft.properties).sort()
  assert.deepEqual(draftFields, createServiceFields)
  assert.equal(schemas.WorkspaceSetupFirstServiceDraft.properties.serviceIntakeOpen, undefined)
  assert.equal(schemas.WorkspaceSetupFirstServiceDraft.additionalProperties, false)

  const expectedMissingFields = [
    'identity.publicDisplayName',
    'identity.designerSlug',
    'scheduling.timeZone',
    'scheduling.workingHours',
    'scheduling.capacitySoftLimit',
    ...createServiceFields.map(field => `firstServiceDraft.${field}`),
  ].sort()
  assert.deepEqual([...schemas.WorkspaceSetupMissingField.enum].sort(), expectedMissingFields)

  // M07 alignment: timeZone, workingHours, and capacitySoftLimit reuse scheduling schemas (default 2)
  assert.equal(
    schemas.WorkspaceSetupScheduling.properties.timeZone.$ref,
    '#/components/schemas/IanaTimeZone',
  )
  assert.equal(
    schemas.WorkspaceSetupScheduling.properties.workingHours.items.$ref,
    '#/components/schemas/WorkingPeriod',
  )
  assert.equal(
    schemas.WorkspaceSetupScheduling.properties.capacitySoftLimit.$ref,
    '#/components/schemas/CapacitySoftLimit',
  )
  assert.equal(schemas.CapacitySoftLimit.default, 2)
  assert.equal(
    schemas.WorkspaceSetupSchedulingPatch.properties.warningsEnabled,
    undefined,
    'warningsEnabled must be server-derived so callers cannot submit contradictory capacity flags',
  )

  // M03 alignment: public identity, canonical service path, and separate lifecycle/exposure flags
  assert.equal(
    schemas.WorkspaceSetupIdentity.properties.publicDisplayName.oneOf[0].$ref,
    '#/components/schemas/PublicDisplayName',
  )
  assert.equal(
    schemas.WorkspaceSetupIdentity.properties.designerSlug.oneOf[0].$ref,
    '#/components/schemas/Slug',
  )
  assert.equal(
    schemas.WorkspaceSetupCreatedFirstService.properties.canonicalServicePath.$ref,
    '#/components/schemas/CanonicalServicePath',
  )
  assert.deepEqual(schemas.WorkspaceSetupCreatedFirstService.properties.lifecycleState.enum, [
    'draft',
    'published',
    'archived',
  ])
})

test('WorkspaceSetup examples satisfy union alignment, readiness consistency, revision recovery, and no-disclosure rules', () => {
  const validateSetupState = getValidator('WorkspaceSetupState')
  const validateConflict = getValidator('WorkspaceSetupConflictProblem')
  const validateRevisionConflict = getValidator('SetupRevisionConflictProblem')
  const validateProblem = getValidator('Problem')

  const stateSchemas = new Set([
    'NotStartedWorkspaceSetupState',
    'InProgressWorkspaceSetupState',
    'CompletedWorkspaceSetupState',
  ])

  const stateExamples = examples.filter(entry => entry.valid && stateSchemas.has(entry.schema))
  assert.ok(stateExamples.length >= 3)
  for (const { name, value } of stateExamples) {
    assert.equal(validateSetupState(value), true, `${name}: must validate in WorkspaceSetupState`)
    if (value.readiness) {
      const missing = value.readiness.missingFields
      assert.equal(
        value.readiness.profileReady,
        !missing.some(field => field.startsWith('identity.')),
        `${name}: profileReady must match identity missingFields`,
      )
      assert.equal(
        value.readiness.schedulingReady,
        !missing.some(field => field.startsWith('scheduling.')),
        `${name}: schedulingReady must match scheduling missingFields`,
      )
      assert.equal(
        value.readiness.firstServiceReady,
        !missing.some(field => field.startsWith('firstServiceDraft.')),
        `${name}: firstServiceReady must match firstServiceDraft missingFields`,
      )
    }
  }

  const created = examples.find(
    entry => entry.valid && entry.schema === 'WorkspaceSetupProvisionCreatedResult',
  ).value
  const existingInProgress = examples.find(
    entry =>
      entry.valid &&
      entry.schema === 'WorkspaceSetupProvisionExistingResult' &&
      entry.value.setup.status === 'in_progress',
  ).value
  const resumedDisabledWarnings = examples.find(
    entry =>
      entry.valid &&
      entry.schema === 'InProgressWorkspaceSetupState' &&
      entry.value.setupRevision === 4,
  ).value
  const reviewSave = examples.find(
    entry =>
      entry.valid &&
      entry.schema === 'UpdateWorkspaceSetupRequest' &&
      entry.value.expectedSetupRevision === 4,
  ).value
  const reviewReady = examples.find(
    entry =>
      entry.valid &&
      entry.schema === 'InProgressWorkspaceSetupState' &&
      entry.value.setupRevision === 5,
  ).value
  const existingCompleted = examples.find(
    entry =>
      entry.valid &&
      entry.schema === 'WorkspaceSetupProvisionExistingResult' &&
      entry.value.setup.status === 'completed',
  ).value
  const completed = examples.find(
    entry =>
      entry.valid &&
      entry.schema === 'WorkspaceSetupCompleteResult' &&
      entry.value.outcome === 'completed',
  ).value
  const replayed = examples.find(
    entry =>
      entry.valid &&
      entry.schema === 'WorkspaceSetupCompleteResult' &&
      entry.value.outcome === 'existing',
  ).value

  // Stable identifiers survive start, repeat/retry, disabled warnings, completion, and replay
  const workspaceId = created.setup.workspaceId
  assert.equal(existingInProgress.setup.workspaceId, workspaceId)
  assert.equal(resumedDisabledWarnings.workspaceId, workspaceId)
  assert.equal(reviewReady.workspaceId, workspaceId)
  assert.equal(existingCompleted.setup.workspaceId, workspaceId)
  assert.equal(completed.setup.workspaceId, workspaceId)
  assert.equal(replayed.setup.workspaceId, workspaceId)
  assert.equal(replayed.setup.firstService.serviceId, completed.setup.firstService.serviceId)
  assert.equal(
    replayed.setup.firstService.serviceRevision,
    completed.setup.firstService.serviceRevision,
  )
  assert.equal(replayed.setup.completedAt, completed.setup.completedAt)

  // Capacity default, replacement, and disabled warnings
  assert.equal(created.setup.scheduling.capacitySoftLimit, 2)
  assert.equal(created.setup.scheduling.warningsEnabled, true)
  assert.equal(existingInProgress.setup.scheduling.capacitySoftLimit, 3)
  assert.equal(existingInProgress.setup.scheduling.warningsEnabled, true)
  assert.equal(reviewSave.scheduling, undefined)
  assert.equal(resumedDisabledWarnings.scheduling.capacitySoftLimit, null)
  assert.equal(resumedDisabledWarnings.scheduling.warningsEnabled, false)
  assert.equal(
    reviewReady.scheduling.capacitySoftLimit,
    resumedDisabledWarnings.scheduling.capacitySoftLimit,
  )
  assert.equal(
    reviewReady.scheduling.warningsEnabled,
    resumedDisabledWarnings.scheduling.warningsEnabled,
  )
  assert.equal(
    completed.setup.scheduling.capacitySoftLimit,
    resumedDisabledWarnings.scheduling.capacitySoftLimit,
  )
  assert.equal(
    completed.setup.scheduling.warningsEnabled,
    resumedDisabledWarnings.scheduling.warningsEnabled,
  )
  assert.equal(
    replayed.setup.scheduling.capacitySoftLimit,
    resumedDisabledWarnings.scheduling.capacitySoftLimit,
  )
  assert.equal(
    replayed.setup.scheduling.warningsEnabled,
    resumedDisabledWarnings.scheduling.warningsEnabled,
  )
  assert.equal(
    existingCompleted.setup.scheduling.capacitySoftLimit,
    resumedDisabledWarnings.scheduling.capacitySoftLimit,
  )
  assert.equal(
    existingCompleted.setup.scheduling.warningsEnabled,
    resumedDisabledWarnings.scheduling.warningsEnabled,
  )

  // Conflict alignment and recovery revision match
  const revConflicts = examples.filter(
    entry => entry.valid && entry.schema === 'SetupRevisionConflictProblem',
  )
  assert.ok(revConflicts.length >= 1)
  for (const { name, value } of revConflicts) {
    assert.equal(validateConflict(value), true, `${name}: must match WorkspaceSetupConflictProblem`)
    assert.equal(
      value.currentSetupRevision,
      value.currentSetup.setupRevision,
      `${name}: currentSetupRevision must match currentSetup.setupRevision`,
    )
    assert.equal(validateSetupState(value.currentSetup), true)
  }

  const nonRevisionConflicts = examples.filter(
    entry =>
      entry.valid &&
      entry.schema === 'WorkspaceSetupConflictProblem' &&
      entry.value.code !== 'setup_revision_conflict',
  )
  assert.ok(nonRevisionConflicts.length >= 4)
  for (const { name, value } of nonRevisionConflicts) {
    assert.equal(validateProblem(value), true, `${name}: must match shared Problem`)
    assert.equal(
      validateRevisionConflict(value),
      false,
      `${name}: must not match SetupRevisionConflictProblem`,
    )
    assert.equal(value.currentSetup, undefined, `${name}: must not disclose setup state`)
    assert.equal(value.workspaceId, undefined, `${name}: must not disclose workspaceId`)
  }

  // Denial examples carry no private identifiers
  const denialExamples = examples.filter(
    entry => entry.valid && entry.name.startsWith('Workspace setup 40'),
  )
  assert.ok(denialExamples.length >= 4)
  for (const { name, value } of denialExamples) {
    assert.equal(validateProblem(value), true, `${name}: must match shared Problem`)
    for (const forbidden of ['workspaceId', 'accountId', 'serviceId', 'email', 'currentSetup']) {
      assert.equal(value[forbidden], undefined, `${name}: must not disclose ${forbidden}`)
    }
  }
})
