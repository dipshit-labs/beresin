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

function assertNoStoreWithoutSessionCookie(bundle, responseRef, label) {
  const resolved = resolveRef(bundle, responseRef)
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

const ALLOWED_DISABLED_KEYS = new Set(['type', 'title', 'status', 'code', 'detail'])
const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

test('registerPasswordAccount documents cross-origin precedence, default-off 503 registration_disabled, no-store headers, and preserved enabled outcomes', () => {
  const op = bundle.paths?.['/accounts']?.post
  assert.ok(op, 'HTTP v2 contract must publish POST /accounts')
  assert.equal(op.operationId, 'registerPasswordAccount')
  assert.deepEqual(op.tags, ['Identity'])
  assert.deepEqual(op.security, [])
  assert.equal(
    op.requestBody?.content?.['application/json']?.schema?.$ref,
    '#/components/schemas/PasswordRegistrationRequest',
  )

  const description = op.description ?? ''
  const crossOriginIndex = description.indexOf('403 cross_origin_forbidden')
  const disabledIndex = description.indexOf('503')
  const conflictIndex = description.indexOf('409 registration_conflict')
  assert.ok(crossOriginIndex >= 0, 'description must specify 403 cross_origin_forbidden')
  assert.ok(disabledIndex > crossOriginIndex, 'cross-origin check must precede disabled gate')
  assert.ok(conflictIndex > disabledIndex, 'disabled gate must precede 409 registration_conflict')
  assert.match(description, /disabled by default/i)
  assert.match(description, /registration_disabled/)
  assert.match(description, /new and existing email addresses/i)
  assert.match(description, /Do not create an Account, issue or rotate a session.*send mail/i)
  assert.match(description, /503 service_unavailable/)
  assert.match(description, /503 email_unavailable/)
  assert.match(description, /422 invalid_password/)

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

  assertNoStoreWithoutSessionCookie(bundle, op.responses?.['403'], 'POST /accounts 403')
  assertNoStoreWithoutSessionCookie(bundle, op.responses?.['409'], 'POST /accounts 409')

  assert.equal(op.responses?.['503']?.$ref, '#/components/responses/RegistrationUnavailable')
  const unavailable = resolveRef(bundle, op.responses?.['503'])
  assert.equal(
    unavailable?.content?.['application/problem+json']?.schema?.$ref,
    '#/components/schemas/RegistrationUnavailableProblem',
  )
  assertNoStoreWithoutSessionCookie(bundle, op.responses?.['503'], 'POST /accounts 503')
})

test('shared Unavailable 503 response remains unchanged for unrelated HTTP v2 operations', () => {
  const sharedUnavailable = bundle.components?.responses?.Unavailable
  assert.ok(sharedUnavailable, 'components.responses.Unavailable must remain published')
  assert.equal(
    sharedUnavailable.content?.['application/problem+json']?.schema?.$ref,
    '#/components/schemas/Problem',
  )
  assertNoStoreWithoutSessionCookie(bundle, sharedUnavailable, 'components.responses.Unavailable')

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
  assert.ok(
    sharedUnavailableCount >= 21,
    `expected at least 21 shared Unavailable 503 operations, got ${sharedUnavailableCount}`,
  )

  const validateProblem = getValidator('Problem')
  const validateRegistrationUnavailable = getValidator('RegistrationUnavailableProblem')
  for (const code of ['service_unavailable', 'email_unavailable', 'upstream_unavailable']) {
    const payload = {
      type: `https://beresin.app/problems/${code}`,
      code,
      status: 503,
      title: 'Service Unavailable',
    }
    assert.equal(validateProblem(payload), true, `${code} must remain valid in Problem`)
    assert.equal(
      validateRegistrationUnavailable(payload),
      true,
      `${code} must remain valid in RegistrationUnavailableProblem`,
    )
  }
})

test('disabled password registration examples enforce uniform non-disclosing 503 registration_disabled and reject enumeration or conflict misclassification', () => {
  const validateRequest = getValidator('PasswordRegistrationRequest')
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
      validateDisabled(value),
      true,
      `${name}: ${JSON.stringify(validateDisabled.errors)}`,
    )
    assert.equal(
      validateUnavailable(value),
      true,
      `${name}: must match RegistrationUnavailableProblem`,
    )
    assert.equal(validateProblem(value), true, `${name}: must match shared Problem`)
    assert.equal(value.status, 503, `${name}: status must be 503`)
    assert.equal(value.code, 'registration_disabled', `${name}: code must be registration_disabled`)
    for (const key of Object.keys(value)) {
      assert.ok(ALLOWED_DISABLED_KEYS.has(key), `${name}: unexpected field ${key}`)
    }
    if (typeof value.detail === 'string') {
      assert.doesNotMatch(value.detail, /@/, `${name}: detail must not echo an email address`)
      assert.doesNotMatch(value.detail, UUID_PATTERN, `${name}: detail must not contain a UUID`)
    }
  }

  const newAddressRequest = {
    email: 'new-client@example.org',
    password: 'correct horse battery staple',
  }
  const existingAddressRequest = {
    email: 'existing-client@example.org',
    password: 'correct horse battery staple',
  }
  assert.equal(validateRequest(newAddressRequest), true)
  assert.equal(validateRequest(existingAddressRequest), true)

  const uniformDisabledResponse = {
    type: 'https://beresin.app/problems/registration_disabled',
    code: 'registration_disabled',
    detail: 'Public password registration is currently disabled.',
    status: 503,
    title: 'Service Unavailable',
  }
  assert.equal(validateDisabled(uniformDisabledResponse), true)
  assert.equal(validateUnavailable(uniformDisabledResponse), true)
  assert.deepEqual(
    { request: newAddressRequest.email, response: uniformDisabledResponse }.response,
    { request: existingAddressRequest.email, response: uniformDisabledResponse }.response,
  )

  const rejectedPayloads = [
    {
      label: '409 registration_conflict',
      value: { type: 'about:blank', code: 'registration_conflict', status: 409, title: 'Conflict' },
    },
    {
      label: '503 registration_conflict',
      value: {
        type: 'about:blank',
        code: 'registration_conflict',
        status: 503,
        title: 'Service Unavailable',
      },
    },
    {
      label: '409 registration_disabled',
      value: { type: 'about:blank', code: 'registration_disabled', status: 409, title: 'Conflict' },
    },
    {
      label: '403 registration_disabled',
      value: {
        type: 'about:blank',
        code: 'registration_disabled',
        status: 403,
        title: 'Forbidden',
      },
    },
    {
      label: '403 cross_origin_forbidden',
      value: {
        type: 'about:blank',
        code: 'cross_origin_forbidden',
        status: 403,
        title: 'Forbidden',
      },
    },
    {
      label: 'accountExists leak',
      value: { ...uniformDisabledResponse, accountExists: true },
    },
    {
      label: 'email leak',
      value: { ...uniformDisabledResponse, email: 'existing-client@example.org' },
    },
    {
      label: 'accountId leak',
      value: { ...uniformDisabledResponse, accountId: '20000000-0000-4000-8000-000000000010' },
    },
    {
      label: 'existingMethods leak',
      value: { ...uniformDisabledResponse, existingMethods: ['google'] },
    },
    {
      label: 'emailVerified leak',
      value: { ...uniformDisabledResponse, emailVerified: true },
    },
    {
      label: 'field errors leak',
      value: {
        ...uniformDisabledResponse,
        errors: [{ message: 'Email already belongs to an Account.', pointer: '/email' }],
      },
    },
  ]

  for (const { label, value } of rejectedPayloads) {
    assert.equal(validateDisabled(value), false, `${label} must fail RegistrationDisabledProblem`)
    assert.equal(
      validateUnavailable(value),
      false,
      `${label} must fail RegistrationUnavailableProblem`,
    )
  }

  assert.equal(
    validateDisabled({ ...uniformDisabledResponse, code: 'service_unavailable' }),
    false,
    'service_unavailable must fail RegistrationDisabledProblem',
  )

  const crossOriginExample = examples.find(
    entry =>
      entry.valid && entry.schema === 'Problem' && entry.value?.code === 'cross_origin_forbidden',
  )
  assert.ok(crossOriginExample, 'expected preserved 403 cross_origin_forbidden example')
  assert.equal(crossOriginExample.value.status, 403)
  assert.equal(validateProblem(crossOriginExample.value), true)
  assert.equal(validateDisabled(crossOriginExample.value), false)
  assert.equal(validateUnavailable(crossOriginExample.value), false)

  const conflictExample = examples.find(
    entry =>
      entry.valid && entry.schema === 'Problem' && entry.value?.code === 'registration_conflict',
  )
  assert.ok(conflictExample, 'expected preserved 409 registration_conflict example')
  assert.equal(conflictExample.value.status, 409)
  assert.equal(validateProblem(conflictExample.value), true)
})
