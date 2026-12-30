import type { ApiError } from './problem'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createHttpV2Transport } from './http-v2-transport'
import { isApiError } from './problem'
import { classifyHttpV2Problem, isSessionExpiredError } from './v2-problem'

interface ContractExampleEntry {
  readonly name: string
  readonly schema: string
  readonly valid: boolean
  readonly value: unknown
}

const HTTP_V2_EXAMPLES: readonly ContractExampleEntry[] = JSON.parse(
  readFileSync(resolve(process.cwd(), '../../contracts/http/v2/examples.json'), 'utf8'),
) as ContractExampleEntry[]

function findContractExample<T>(schema: string, name: string): T {
  const match = HTTP_V2_EXAMPLES.find(
    entry => entry.valid && entry.schema === schema && entry.name === name,
  )
  if (!match) {
    throw new Error(`Missing canonical HTTP v2 example: ${schema} :: ${name}`)
  }
  return match.value as T
}

async function captureRejection(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }
  throw new Error('Expected promise to reject, but it resolved.')
}

describe('Shared HTTP v2 transport and safe problem mapping', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('executes representative Account contract examples with credentials include, no-store, and 204 sign-out', async () => {
    const signInRequest = findContractExample<Record<string, unknown>>(
      'PasswordSignInRequest',
      'Sign in with email, password, and unfinished Brief return path',
    )
    const signInResult = findContractExample<Record<string, unknown>>(
      'AccountAuthResult',
      'Designer with a Workspace returns to the Designer Inbox',
    )
    const sessionExample = findContractExample<Record<string, unknown>>(
      'Session',
      'Unverified Account session with its own Workspace',
    )

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(signInResult), {
          headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(sessionExample), {
          headers: { 'cache-control': 'no-store', 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          headers: { 'cache-control': 'no-store' },
          status: 204,
        }),
      )

    const onSessionExpired = vi.fn()
    const transport = createHttpV2Transport({
      fetchImpl: fetchMock,
      onSessionExpired,
    })

    const auth = await transport.post('/session/password', signInRequest, {
      suppressSessionExpiryNotification: true,
    })
    expect(auth).toStrictEqual(signInResult)

    const session = await transport.get('/session')
    expect(session).toStrictEqual(sessionExample)

    const signedOut = await transport.delete('/session')
    expect(signedOut).toBeUndefined()

    expect(onSessionExpired).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(3)

    const [signInUrl, signInInit] = fetchMock.mock.calls[0] ?? []
    expect(signInUrl).toBe('/api/v2/session/password')
    expect(signInInit?.credentials).toBe('include')
    expect(signInInit?.cache).toBe('no-store')
    expect(signInInit?.method).toBe('POST')

    const [signOutUrl, signOutInit] = fetchMock.mock.calls[2] ?? []
    expect(signOutUrl).toBe('/api/v2/session')
    expect(signOutInit?.method).toBe('DELETE')
    expect(signOutInit?.credentials).toBe('include')
  })

  it('executes representative Service contract examples through the same transport with Idempotency-Key and optional caller parser', async () => {
    const defaultPolicy = findContractExample<Record<string, unknown>>(
      'WorkspaceDefaultPolicy',
      'Valid WorkspaceDefaultPolicy',
    )
    const servicePatch = findContractExample<Record<string, unknown>>(
      'UpdateWorkspaceServiceRequest',
      'Valid UpdateWorkspaceServiceRequest partial patch',
    )
    const serviceRecord = findContractExample<Record<string, unknown>>(
      'AuthorizedServiceAuthoringRecord',
      'Valid AuthorizedServiceAuthoringRecord',
    )
    const idempotencyKey = findContractExample<string>(
      'IdempotencyKey',
      'Unprefixed UUIDv4 with RFC variant',
    )

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(defaultPolicy), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(serviceRecord), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )

    const transport = createHttpV2Transport({ fetchImpl: fetchMock })

    const policy = await transport.get('/workspace/default-policy')
    expect(policy).toStrictEqual(defaultPolicy)

    const updated = await transport.patch(
      '/workspace/services/01950f42-0000-7000-8000-000000000100',
      servicePatch,
      {
        idempotencyKey,
        parse: payload => {
          if (typeof payload !== 'object' || payload === null || !('serviceId' in payload)) {
            throw new Error('Unexpected service record shape')
          }
          return payload as Record<string, unknown>
        },
      },
    )
    expect(updated).toStrictEqual(serviceRecord)

    const [patchUrl, patchInit] = fetchMock.mock.calls[1] ?? []
    expect(patchUrl).toBe('/api/v2/workspace/services/01950f42-0000-7000-8000-000000000100')
    expect(patchInit?.credentials).toBe('include')
    expect(patchInit?.cache).toBe('no-store')
    const headers = new Headers(patchInit?.headers)
    expect(headers.get('idempotency-key')).toBe(idempotencyKey)
    expect(headers.get('content-type')).toBe('application/json')
  })

  it('maps canonical Account and Service problems including 503 registration_disabled, 409 revision vs slug conflicts, 422 pointers, and 429 Retry-After', async () => {
    const unauthorizedProblem = findContractExample<Record<string, unknown>>(
      'Problem',
      'Missing or expired session returns unauthorized',
    )
    const invalidCredentialsProblem = findContractExample<Record<string, unknown>>(
      'Problem',
      'Invalid password sign-in returns generic invalid credentials',
    )
    const weakPasswordProblem = findContractExample<Record<string, unknown>>(
      'Problem',
      'Weak reset password points to newPassword',
    )
    const currencyMismatchProblem = findContractExample<Record<string, unknown>>(
      'Problem',
      'Cross-currency Money returns currency_mismatch',
    )

    const onSessionExpired = vi.fn()
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'registration_disabled',
            status: 503,
            title: 'Service Unavailable',
          }),
          { headers: { 'content-type': 'application/problem+json' }, status: 503 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'service_revision_conflict',
            status: 409,
            title: 'Conflict',
          }),
          { headers: { 'content-type': 'application/problem+json' }, status: 409 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'service_slug_conflict',
            errors: [{ message: 'Slug already exists.', pointer: '/slug' }],
            status: 409,
            title: 'Conflict',
          }),
          { headers: { 'content-type': 'application/problem+json' }, status: 409 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(weakPasswordProblem), {
          headers: { 'content-type': 'application/problem+json' },
          status: 422,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(currencyMismatchProblem), {
          headers: { 'content-type': 'application/problem+json' },
          status: 422,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'rate_limited',
            status: 429,
            title: 'Too Many Requests',
          }),
          {
            headers: { 'content-type': 'application/problem+json', 'retry-after': '30' },
            status: 429,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(invalidCredentialsProblem), {
          headers: { 'content-type': 'application/problem+json' },
          status: 401,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(unauthorizedProblem), {
          headers: { 'content-type': 'application/problem+json' },
          status: 401,
        }),
      )

    const transport = createHttpV2Transport({ fetchImpl: fetchMock, onSessionExpired })

    const registrationDisabledError = await captureRejection(() =>
      transport.post('/accounts', { email: 'new@example.org', password: 'valid-password-123' }),
    )
    expect(classifyHttpV2Problem(registrationDisabledError)).toMatchObject({
      category: 'registration_disabled',
      code: 'registration_disabled',
      isSessionExpired: false,
      status: 503,
    })

    const revisionConflictError = await captureRejection(() =>
      transport.patch('/workspace/services/svc-1', { expectedServiceRevision: 1 }),
    )
    expect(classifyHttpV2Problem(revisionConflictError)).toMatchObject({
      category: 'conflict',
      code: 'service_revision_conflict',
      conflictKind: 'revision',
      status: 409,
    })

    const slugConflictError = await captureRejection(() =>
      transport.patch('/workspace/services/svc-1', { slug: 'poster-konser-a3' }),
    )
    expect(classifyHttpV2Problem(slugConflictError)).toMatchObject({
      category: 'conflict',
      code: 'service_slug_conflict',
      conflictKind: 'slug',
      fieldErrors: { slug: 'Slug already exists.' },
      status: 409,
    })

    const weakPasswordError = await captureRejection(() =>
      transport.post('/auth/password-reset/confirm', { newPassword: 'short', token: 't' }),
    )
    expect(classifyHttpV2Problem(weakPasswordError)).toMatchObject({
      category: 'validation',
      code: 'invalid_password',
      status: 422,
      fieldErrors: {
        newPassword: 'Use at least 12 characters with at least one visible character.',
      },
    })

    const currencyMismatchError = await captureRejection(() =>
      transport.post('/workspace/services', {}),
    )
    expect(classifyHttpV2Problem(currencyMismatchError)).toMatchObject({
      category: 'validation',
      code: 'currency_mismatch',
      status: 422,
    })

    const rateLimitError = await captureRejection(() =>
      transport.post('/auth/password-reset/request', { email: 'client@example.org' }),
    )
    expect(classifyHttpV2Problem(rateLimitError)).toMatchObject({
      category: 'rate_limited',
      code: 'rate_limited',
      retryAfterSeconds: 30,
      status: 429,
    })

    const credentialsError = await captureRejection(() =>
      transport.post('/session/password', { email: 'client@example.org', password: 'wrong' }),
    )
    expect(isSessionExpiredError(credentialsError)).toBe(false)
    expect(classifyHttpV2Problem(credentialsError)).toMatchObject({
      category: 'credentials',
      code: 'invalid_credentials',
      isSessionExpired: false,
      status: 401,
    })
    expect(onSessionExpired).not.toHaveBeenCalled()

    const sessionExpiredError = await captureRejection(() => transport.get('/workspace/services'))
    expect(isSessionExpiredError(sessionExpiredError)).toBe(true)
    expect(classifyHttpV2Problem(sessionExpiredError)).toMatchObject({
      category: 'session_expired',
      code: 'unauthorized',
      isSessionExpired: true,
      status: 401,
    })
    expect(onSessionExpired).toHaveBeenCalledTimes(1)
    expect(onSessionExpired).toHaveBeenCalledWith({
      code: 'unauthorized',
      method: 'GET',
      path: '/workspace/services',
      status: 401,
    })
  })

  it('rejects proofs, tokens, and passwords in query parameters before issuing fetch and never logs secrets', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const transport = createHttpV2Transport({ fetchImpl: fetchMock })

    const unsafeCalls = [
      () => transport.get('/auth/email-verification/confirm?token=secret-verification-token'),
      () =>
        transport.get('/session/link-method', {
          query: { currentMethodProof: 'secret-proof-value' },
        }),
      () => transport.get('/session', { query: { password: 'secret-password' } }),
      () => transport.get('/auth/email-verification/confirm#token=fragment-secret'),
      () =>
        createHttpV2Transport({ baseUrl: '/', fetchImpl: fetchMock }).get('//evil.example/session'),
      () => transport.get('/session/\u0000bad'),
    ]

    for (const run of unsafeCalls) {
      const error = await captureRejection(run)
      expect(isApiError(error)).toBe(true)
      const apiError = error as ApiError
      expect(apiError.status).toBe(400)
      expect(apiError.message).not.toContain('secret-')
      expect(apiError.message).not.toContain('fragment-secret')
    }

    expect(fetchMock).not.toHaveBeenCalled()
    expect(logSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('classifies response body stream failures as retryable network_error, malformed JSON as 502 invalid_response, and preserves AbortError', async () => {
    const streamErrorResponse = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('terminated'))
        },
      }),
      { headers: { 'content-type': 'application/json' }, status: 200 },
    )

    const abortErrorResponse = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new DOMException('The operation was aborted.', 'AbortError'))
        },
      }),
      { headers: { 'content-type': 'application/json' }, status: 200 },
    )

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(streamErrorResponse)
      .mockResolvedValueOnce(
        new Response('{invalid-json', {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(abortErrorResponse)

    const transport = createHttpV2Transport({ fetchImpl: fetchMock })

    const networkErr = await captureRejection(() => transport.get('/session'))
    expect(isApiError(networkErr)).toBe(true)
    expect((networkErr as ApiError).isNetworkError).toBe(true)
    expect(classifyHttpV2Problem(networkErr)).toMatchObject({
      category: 'network',
      code: 'network_error',
      status: 503,
    })

    const parseErr = await captureRejection(() => transport.get('/session'))
    expect(isApiError(parseErr)).toBe(true)
    expect((parseErr as ApiError).isNetworkError).toBe(false)
    expect(classifyHttpV2Problem(parseErr)).toMatchObject({
      category: 'unexpected',
      code: 'invalid_response',
      status: 502,
    })

    const abortErr = await captureRejection(() => transport.get('/session'))
    expect(isApiError(abortErr)).toBe(false)
    expect((abortErr as Error).name).toBe('AbortError')
  })
})
