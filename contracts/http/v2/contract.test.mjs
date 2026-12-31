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
    description.includes('omit `errors`'),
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
  assert.ok(
    sharedCount >= 17,
    `expected at least 17 unrelated operations using Unprocessable, got ${sharedCount}`,
  )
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

  const invalidMissingExamples = examples.filter(
    entry => !entry.valid && entry.schema === 'BriefMissingRequiredFieldProblem',
  )
  assert.ok(
    invalidMissingExamples.length >= 13,
    'expected rejected BriefMissingRequiredFieldProblem examples',
  )
  for (const { name, value } of invalidMissingExamples) {
    if (value?.code === 'missing_required_field') {
      assert.equal(
        validateSubmissionUnprocessable(value),
        false,
        `${name}: must also be rejected by BriefSubmissionUnprocessableProblem`,
      )
    } else if (value?.status === 422 && value?.code !== 'invalid_field_answer') {
      assert.equal(
        validateSubmissionUnprocessable(value),
        true,
        `${name}: preserved 422 code must stay valid under BriefSubmissionUnprocessableProblem`,
      )
    }
  }

  const invalidAnswerExamples = examples.filter(
    entry => !entry.valid && entry.schema === 'BriefInvalidFieldAnswerProblem',
  )
  assert.ok(
    invalidAnswerExamples.length >= 18,
    'expected rejected BriefInvalidFieldAnswerProblem examples',
  )
  for (const { name, value } of invalidAnswerExamples) {
    if (value?.code === 'invalid_field_answer') {
      assert.equal(
        validateSubmissionUnprocessable(value),
        false,
        `${name}: must also be rejected by BriefSubmissionUnprocessableProblem`,
      )
    } else if (value?.status === 422 && value?.code !== 'missing_required_field') {
      assert.equal(
        validateSubmissionUnprocessable(value),
        true,
        `${name}: preserved 422 code must stay valid under BriefSubmissionUnprocessableProblem`,
      )
    }
  }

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

  const preservedNon422Codes = [
    [400, 'invalid_request'],
    [401, 'unauthorized'],
    [403, 'self_commission_not_allowed'],
    [409, 'service_changed'],
    [409, 'intake_closed'],
    [409, 'idempotency_key_conflict'],
  ]
  for (const [status, code] of preservedNon422Codes) {
    assert.equal(
      validateSubmissionUnprocessable({
        type: 'about:blank',
        code,
        status,
        title: 'Non-422 problem',
      }),
      false,
      `${status} ${code} must not match BriefSubmissionUnprocessableProblem`,
    )
  }
})
