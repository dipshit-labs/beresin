import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DELETE, GET, PATCH, POST, PUT } from './route'

describe('/api/v2/[...path] shared runtime proxy route', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('forwards allowlisted Account auth/CSRF headers and multiple separate Set-Cookie headers while stripping host and hop-by-hop headers', async () => {
    vi.stubEnv('API_ORIGIN', 'http://127.0.0.1:9090')
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const upstreamHeaders = new Headers({
      connection: 'keep-alive',
      'content-encoding': 'gzip',
      'content-type': 'application/json',
      'retry-after': '45',
      'transfer-encoding': 'chunked',
      'x-request-id': 'req-v2-resp-1',
    })
    upstreamHeaders.append(
      'set-cookie',
      'account_session=opaque-rotated-token; Path=/api/v2; HttpOnly; Secure; SameSite=Lax',
    )
    upstreamHeaders.append(
      'set-cookie',
      'oauth_transaction=; Max-Age=0; Path=/api/v2; HttpOnly; Secure; SameSite=Lax',
    )

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          returnTo: { fallbackApplied: false, path: '/dashboard' },
          session: { accountId: '10000000-0000-4000-8000-000000000001', emailVerified: true },
          sessionExpiresAt: '2027-01-05T00:00:00Z',
        }),
        { headers: upstreamHeaders, status: 200 },
      ),
    )

    const request = new NextRequest('http://localhost:3000/api/v2/session/password', {
      body: JSON.stringify({ email: 'client@example.org', password: 'secret-password-value' }),
      method: 'POST',
      headers: {
        accept: 'application/json',
        'accept-encoding': 'gzip, br',
        connection: 'keep-alive',
        'content-type': 'application/json',
        cookie: 'account_session=prior-secret-session',
        host: 'evil.example',
        'keep-alive': 'timeout=5',
        origin: 'http://localhost:3000',
        'proxy-authorization': 'Basic leaked',
        'sec-fetch-site': 'same-origin',
        'transfer-encoding': 'chunked',
        upgrade: 'websocket',
        'x-custom-untrusted': 'drop-me',
        'x-forwarded-for': '203.0.113.10',
        'x-request-id': 'req-v2-1',
      },
    })

    const response = await POST(request, {
      params: Promise.resolve({ path: ['session', 'password'] }),
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [targetUrl, init] = fetchSpy.mock.calls[0] ?? []
    expect(targetUrl).toBe('http://127.0.0.1:9090/api/v2/session/password')
    expect(init?.method).toBe('POST')
    expect(init?.redirect).toBe('manual')
    expect(init?.signal).toBeDefined()

    const sentHeaders = init?.headers as Headers
    expect(sentHeaders.get('accept')).toBe('application/json')
    expect(sentHeaders.get('content-type')).toBe('application/json')
    expect(sentHeaders.get('cookie')).toBe('account_session=prior-secret-session')
    expect(sentHeaders.get('origin')).toBe('http://localhost:3000')
    expect(sentHeaders.get('sec-fetch-site')).toBe('same-origin')
    expect(sentHeaders.get('x-forwarded-for')).toBe('203.0.113.10')
    expect(sentHeaders.get('x-request-id')).toBe('req-v2-1')
    expect(sentHeaders.get('host')).toBeNull()
    expect(sentHeaders.get('connection')).toBeNull()
    expect(sentHeaders.get('accept-encoding')).toBeNull()
    expect(sentHeaders.get('keep-alive')).toBeNull()
    expect(sentHeaders.get('proxy-authorization')).toBeNull()
    expect(sentHeaders.get('transfer-encoding')).toBeNull()
    expect(sentHeaders.get('upgrade')).toBeNull()
    expect(sentHeaders.get('x-custom-untrusted')).toBeNull()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(response.headers.get('retry-after')).toBe('45')
    expect(response.headers.get('x-request-id')).toBe('req-v2-resp-1')
    expect(response.headers.get('connection')).toBeNull()
    expect(response.headers.get('content-encoding')).toBeNull()
    expect(response.headers.get('transfer-encoding')).toBeNull()
    expect(response.headers.getSetCookie()).toStrictEqual([
      'account_session=opaque-rotated-token; Path=/api/v2; HttpOnly; Secure; SameSite=Lax',
      'oauth_transaction=; Max-Age=0; Path=/api/v2; HttpOnly; Secure; SameSite=Lax',
    ])

    expect(logSpy).not.toHaveBeenCalled()
    expect(infoSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('forwards authorization, referer, sec-fetch-site, and Idempotency-Key on workspace Service PATCH while merging Vary: Cookie', async () => {
    vi.stubEnv('API_ORIGIN', 'http://127.0.0.1:8080')

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      expect(String(input)).toBe(
        'http://127.0.0.1:8080/api/v2/workspace/services/01950f42-0000-7000-8000-000000000100',
      )
      expect(init?.method).toBe('PATCH')
      expect(init?.redirect).toBe('manual')

      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer scoped-token')
      expect(headers.get('cookie')).toBe('account_session=opaque-session')
      expect(headers.get('idempotency-key')).toBe('54A08B7D-2E82-4D65-B625-8D63AE309512')
      expect(headers.get('origin')).toBe('http://127.0.0.1:3000')
      expect(headers.get('referer')).toBe('http://127.0.0.1:3000/workspace/services')
      expect(headers.get('sec-fetch-site')).toBe('same-origin')
      expect(headers.get('host')).toBeNull()

      const upstreamHeaders = new Headers({
        'cache-control': 'public, max-age=120',
        'content-type': 'application/json',
        vary: 'Accept-Encoding',
      })
      upstreamHeaders.append('set-cookie', 'account_session=rotated; HttpOnly; Path=/api/v2')
      return new Response(JSON.stringify({ serviceRevision: 2 }), {
        headers: upstreamHeaders,
        status: 200,
      })
    })

    const request = new NextRequest(
      'http://127.0.0.1:3000/api/v2/workspace/services/01950f42-0000-7000-8000-000000000100',
      {
        body: JSON.stringify({ name: 'Poster Konser A3, 300 DPI', expectedServiceRevision: 1 }),
        method: 'PATCH',
        headers: {
          authorization: 'Bearer scoped-token',
          'content-type': 'application/json',
          cookie: 'account_session=opaque-session',
          host: 'evil.example',
          'idempotency-key': '54A08B7D-2E82-4D65-B625-8D63AE309512',
          origin: 'http://127.0.0.1:3000',
          referer: 'http://127.0.0.1:3000/workspace/services',
          'sec-fetch-site': 'same-origin',
        },
      },
    )

    const response = await PATCH(request, {
      params: Promise.resolve({
        path: ['workspace', 'services', '01950f42-0000-7000-8000-000000000100'],
      }),
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('vary')).toBe('Accept-Encoding, Cookie')
    expect(response.headers.getSetCookie()).toStrictEqual([
      'account_session=rotated; HttpOnly; Path=/api/v2',
    ])
    await expect(response.json()).resolves.toStrictEqual({ serviceRevision: 2 })
  })

  it('forwards DELETE /session 204 without body and preserves Set-Cookie, no-store, and Vary: Cookie', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 204,
        headers: {
          'set-cookie': 'account_session=; Max-Age=0; Path=/api/v2; HttpOnly; Secure; SameSite=Lax',
        },
      }),
    )

    const signOutReq = new NextRequest('http://localhost:3000/api/v2/session', {
      method: 'DELETE',
      headers: {
        cookie: 'account_session=active-session',
        origin: 'http://localhost:3000',
        'sec-fetch-site': 'same-origin',
      },
    })

    const signOutRes = await DELETE(signOutReq, {
      params: Promise.resolve({ path: ['session'] }),
    })

    expect(signOutRes.status).toBe(204)
    expect(signOutRes.body).toBeNull()
    expect(signOutRes.headers.get('cache-control')).toBe('no-store')
    expect(signOutRes.headers.get('vary')).toBe('Cookie')
    expect(signOutRes.headers.getSetCookie()).toStrictEqual([
      'account_session=; Max-Age=0; Path=/api/v2; HttpOnly; Secure; SameSite=Lax',
    ])
  })

  it('enforces Cache-Control: no-store and merges Vary: Cookie across upstream error statuses (401, 403, 409, 429, 503)', async () => {
    const errorCases = [
      { code: 'unauthorized', retryAfter: null, status: 401, vary: 'Origin' },
      { code: 'cross_origin_forbidden', retryAfter: null, status: 403, vary: 'Origin, Cookie' },
      { code: 'service_revision_conflict', retryAfter: null, status: 409, vary: 'Accept-Encoding' },
      { code: 'rate_limited', retryAfter: '60', status: 429, vary: '' },
      { code: 'registration_disabled', retryAfter: null, status: 503, vary: '' },
    ] as const

    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    for (const item of errorCases) {
      const headers = new Headers({ 'content-type': 'application/problem+json' })
      if (item.vary) {
        headers.set('vary', item.vary)
      }
      if (item.retryAfter) {
        headers.set('retry-after', item.retryAfter)
      }
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: item.code,
            status: item.status,
            title: 'Error',
          }),
          { headers, status: item.status },
        ),
      )

      const req = new NextRequest('http://localhost:3000/api/v2/accounts', {
        body: JSON.stringify({ email: 'client@example.org' }),
        headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
        method: 'POST',
      })
      const res = await POST(req, { params: Promise.resolve({ path: ['accounts'] }) })

      expect(res.status).toBe(item.status)
      expect(res.headers.get('cache-control')).toBe('no-store')
      const varyTokens = (res.headers.get('vary') ?? '').split(',').map(token => token.trim())
      expect(varyTokens).toContain('Cookie')
      expect(varyTokens.filter(token => token.toLowerCase() === 'cookie')).toHaveLength(1)
      expect(res.headers.get('retry-after')).toBe(item.retryAfter)
      await expect(res.json()).resolves.toMatchObject({ code: item.code, status: item.status })
    }
  })

  it('rejects path traversal, empty, and control-character segments with 400 invalid_path, no-store, and Vary: Cookie', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const malformedCases: readonly string[][] = [
      [],
      ['..', '..', 'v1', 'demo'],
      ['workspace', '..', 'admin'],
      ['workspace', '.', 'services'],
      ['workspace', 'services/evil'],
      ['workspace', 'services\\evil'],
      ['workspace', 'bad\u0000segment'],
    ]

    for (const segments of malformedCases) {
      const req = new NextRequest('http://localhost:3000/api/v2/workspace/test', { method: 'GET' })
      const res = await GET(req, {
        params: Promise.resolve({ path: segments }),
      })

      expect(res.status).toBe(400)
      expect(res.headers.get('content-type')).toBe('application/problem+json')
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(res.headers.get('vary')).toBe('Cookie')
      await expect(res.json()).resolves.toMatchObject({
        code: 'invalid_path',
        status: 400,
      })
    }

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('returns safe 503 upstream_unavailable with no-store and Vary: Cookie on network failure or timeout without leaking internal details', async () => {
    vi.stubEnv('API_ORIGIN', 'http://10.0.0.55:8080')
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('connect ECONNREFUSED 10.0.0.55:8080'))
      .mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'))

    for (let index = 0; index < 2; index += 1) {
      const req = new NextRequest('http://localhost:3000/api/v2/workspace/default-policy', {
        method: 'GET',
      })
      const res = await GET(req, {
        params: Promise.resolve({ path: ['workspace', 'default-policy'] }),
      })

      expect(res.status).toBe(503)
      expect(res.headers.get('content-type')).toBe('application/problem+json')
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(res.headers.get('vary')).toBe('Cookie')

      const bodyText = await res.text()
      expect(bodyText).not.toContain('10.0.0.55')
      expect(bodyText).not.toContain('ECONNREFUSED')
      expect(bodyText).not.toContain('TimeoutError')
      expect(JSON.parse(bodyText)).toMatchObject({
        code: 'upstream_unavailable',
        status: 503,
      })
    }
  })

  it('preserves redirect manual handling and supports PUT without mutating public unauthenticated Vary needlessly', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ serviceSlug: 'poster-konser-a3' }), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          headers: { location: '/workspace/services' },
          status: 302,
        }),
      )

    const publicReq = new NextRequest(
      'http://localhost:3000/api/v2/public/designers/nalavisual/services/poster-konser-a3',
      { method: 'GET' },
    )
    const publicRes = await GET(publicReq, {
      params: Promise.resolve({
        path: ['public', 'designers', 'nalavisual', 'services', 'poster-konser-a3'],
      }),
    })
    expect(publicRes.status).toBe(200)
    expect(publicRes.headers.get('cache-control')).toBe('no-store')
    expect(publicRes.headers.get('vary')).toBeNull()

    const putReq = new NextRequest('http://localhost:3000/api/v2/workspace/settings', {
      body: JSON.stringify({ updated: true }),
      headers: { 'content-type': 'application/json', cookie: 'account_session=tok' },
      method: 'PUT',
    })
    const putRes = await PUT(putReq, {
      params: Promise.resolve({ path: ['workspace', 'settings'] }),
    })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(putRes.status).toBe(302)
    expect(putRes.headers.get('location')).toBe('/workspace/services')
    expect(putRes.headers.get('cache-control')).toBe('no-store')
    expect(putRes.headers.get('vary')).toBe('Cookie')
  })

  it('returns 503 upstream_unavailable when API_ORIGIN is malformed and 400 invalid_request when request body fails to read', async () => {
    vi.stubEnv('API_ORIGIN', 'not-a-valid-url')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const badOriginReq = new NextRequest('http://localhost:3000/api/v2/session', { method: 'GET' })
    const badOriginRes = await GET(badOriginReq, {
      params: Promise.resolve({ path: ['session'] }),
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(badOriginRes.status).toBe(503)
    expect(badOriginRes.headers.get('cache-control')).toBe('no-store')
    expect(badOriginRes.headers.get('vary')).toBe('Cookie')
    await expect(badOriginRes.json()).resolves.toMatchObject({
      code: 'upstream_unavailable',
      status: 503,
    })

    vi.stubEnv('API_ORIGIN', 'http://127.0.0.1:8080')
    const brokenBodyReq = new NextRequest('http://localhost:3000/api/v2/session/password', {
      body: JSON.stringify({ email: 'client@example.org' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    vi.spyOn(brokenBodyReq, 'arrayBuffer').mockRejectedValueOnce(new TypeError('stream aborted'))

    const brokenBodyRes = await POST(brokenBodyReq, {
      params: Promise.resolve({ path: ['session', 'password'] }),
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(brokenBodyRes.status).toBe(400)
    expect(brokenBodyRes.headers.get('cache-control')).toBe('no-store')
    expect(brokenBodyRes.headers.get('vary')).toBe('Cookie')
    await expect(brokenBodyRes.json()).resolves.toMatchObject({
      code: 'invalid_request',
      status: 400,
    })
  })

  it('allows https and trusted internal http API_ORIGIN values while rejecting remote plaintext http, non-http schemes, or embedded credentials', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    for (const disallowedOrigin of [
      'http://api.example.com:8080',
      'http://172.32.0.1:8080',
      'http://169.254.169.254',
      'ftp://api.example.com',
      'https://user:pass@api.beresin.example',
    ]) {
      vi.stubEnv('API_ORIGIN', disallowedOrigin)
      const req = new NextRequest('http://localhost:3000/api/v2/session', { method: 'GET' })
      const res = await GET(req, { params: Promise.resolve({ path: ['session'] }) })

      expect(res.status).toBe(503)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(res.headers.get('vary')).toBe('Cookie')
      await expect(res.json()).resolves.toMatchObject({
        code: 'upstream_unavailable',
        status: 503,
      })
    }
    expect(fetchSpy).not.toHaveBeenCalled()

    const allowedOrigins = [
      'http://api:8080',
      'http://[::1]:8080',
      'http://172.16.0.1:8080',
      'http://192.168.1.10:8080',
      'https://api.beresin.example',
    ] as const
    for (const allowedOrigin of allowedOrigins) {
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          headers: { 'content-type': 'application/json' },
          status: 200,
        }),
      )
      vi.stubEnv('API_ORIGIN', allowedOrigin)
      const req = new NextRequest('http://localhost:3000/api/v2/session', { method: 'GET' })
      const res = await GET(req, { params: Promise.resolve({ path: ['session'] }) })
      expect(res.status).toBe(200)
    }
    expect(fetchSpy).toHaveBeenCalledTimes(allowedOrigins.length)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('http://api:8080/api/v2/session')
    expect(fetchSpy.mock.calls[1]?.[0]).toBe('http://[::1]:8080/api/v2/session')
    expect(fetchSpy.mock.calls[4]?.[0]).toBe('https://api.beresin.example/api/v2/session')
  })
})
