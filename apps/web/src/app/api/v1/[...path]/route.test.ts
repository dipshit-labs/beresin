import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DELETE, GET, POST, PUT } from './route'

describe('/api/v1/[...path] runtime proxy route', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('forwards allowlisted headers, query string, and all set-cookie headers while stripping hop-by-hop and accept-encoding headers', async () => {
    vi.stubEnv('API_ORIGIN', 'http://127.0.0.1:9090')

    const upstreamHeaders = new Headers({
      connection: 'keep-alive',
      'content-encoding': 'gzip',
      'content-type': 'application/json',
      'transfer-encoding': 'chunked',
      vary: 'Cookie',
    })
    upstreamHeaders.append('set-cookie', 'designer_session=tok1; Path=/api/v1; HttpOnly')
    upstreamHeaders.append('set-cookie', 'csrf_hint=1; Path=/api/v1')

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), { headers: upstreamHeaders, status: 200 }),
      )

    const request = new NextRequest(
      'http://localhost:3000/api/v1/designer/services?status=active',
      {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'accept-encoding': 'gzip, br',
          connection: 'keep-alive',
          cookie: 'designer_session=abc',
          host: 'evil.example',
          'keep-alive': 'timeout=5',
          'proxy-authorization': 'Basic secret',
          'transfer-encoding': 'chunked',
          upgrade: 'websocket',
          'x-forwarded-for': '203.0.113.10, 10.0.0.2',
          'x-request-id': 'req-123',
        },
      },
    )

    const response = await GET(request, {
      params: Promise.resolve({ path: ['designer', 'services'] }),
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [targetUrl, init] = fetchSpy.mock.calls[0] ?? []
    expect(targetUrl).toBe('http://127.0.0.1:9090/api/v1/designer/services?status=active')
    expect(init?.method).toBe('GET')
    expect(init?.redirect).toBe('manual')

    const sentHeaders = init?.headers as Headers
    expect(sentHeaders.get('cookie')).toBe('designer_session=abc')
    expect(sentHeaders.get('x-forwarded-for')).toBe('203.0.113.10, 10.0.0.2')
    expect(sentHeaders.get('x-request-id')).toBe('req-123')
    expect(sentHeaders.get('host')).toBeNull()
    expect(sentHeaders.get('connection')).toBeNull()
    expect(sentHeaders.get('accept-encoding')).toBeNull()
    expect(sentHeaders.get('transfer-encoding')).toBeNull()
    expect(sentHeaders.get('keep-alive')).toBeNull()
    expect(sentHeaders.get('proxy-authorization')).toBeNull()
    expect(sentHeaders.get('upgrade')).toBeNull()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('connection')).toBeNull()
    expect(response.headers.get('content-encoding')).toBeNull()
    expect(response.headers.get('transfer-encoding')).toBeNull()
    expect(response.headers.getSetCookie()).toStrictEqual([
      'designer_session=tok1; Path=/api/v1; HttpOnly',
      'csrf_hint=1; Path=/api/v1',
    ])
  })

  it('returns 204 without body and returns RFC 9457 503 problem when upstream is unreachable', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(null, {
          headers: { 'set-cookie': 'designer_session=; Max-Age=0; Path=/api/v1' },
          status: 204,
        }),
      )
      .mockRejectedValueOnce(new TypeError('fetch failed'))

    const signOutReq = new NextRequest('http://localhost:3000/api/v1/designer/session', {
      method: 'DELETE',
    })
    const signOutRes = await DELETE(signOutReq, {
      params: Promise.resolve({ path: ['designer', 'session'] }),
    })
    expect(signOutRes.status).toBe(204)
    expect(signOutRes.body).toBeNull()
    expect(signOutRes.headers.getSetCookie()).toStrictEqual([
      'designer_session=; Max-Age=0; Path=/api/v1',
    ])

    const failReq = new NextRequest('http://localhost:3000/api/v1/designer/session', {
      body: JSON.stringify({ email: 'demo@beresin.app', password: 'x' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    const failRes = await POST(failReq, {
      params: Promise.resolve({ path: ['designer', 'session'] }),
    })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(failRes.status).toBe(503)
    expect(failRes.headers.get('content-type')).toBe('application/problem+json')
    const problem = (await failRes.json()) as { code: string; status: number }
    expect(problem.code).toBe('upstream_unavailable')
    expect(problem.status).toBe(503)
  })

  it('rejects path traversal segments to prevent escaping /api/v1/', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const req = new NextRequest('http://localhost:3000/api/v1/../../admin', { method: 'GET' })
    const res = await GET(req, {
      params: Promise.resolve({ path: ['..', '..', 'admin'] }),
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toBe('application/problem+json')
    const problem = (await res.json()) as { code: string }
    expect(problem.code).toBe('invalid_path')
  })

  it('enforces Cache-Control: no-store and Vary: Cookie on private guest commission and demo session endpoints', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'comm-1', status: 'Open' }), {
          status: 200,
          headers: {
            'cache-control': 'public, max-age=300',
            'content-type': 'application/json',
            vary: 'Accept-Encoding',
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 204,
          headers: {
            'set-cookie': 'guest_session=opaque; Path=/api/v1; HttpOnly; Secure; SameSite=Lax',
          },
        }),
      )

    const commissionReq = new NextRequest('http://localhost:3000/api/v1/commissions/comm-1', {
      method: 'GET',
    })
    const commissionRes = await GET(commissionReq, {
      params: Promise.resolve({ path: ['commissions', 'comm-1'] }),
    })

    expect(commissionRes.status).toBe(200)
    expect(commissionRes.headers.get('cache-control')).toBe('no-store')
    expect(commissionRes.headers.get('vary')).toBe('Accept-Encoding, Cookie')

    const verifyReq = new NextRequest('http://localhost:3000/api/v1/commissions/comm-1/verify', {
      body: JSON.stringify({ token: 'tok-123' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    const verifyRes = await POST(verifyReq, {
      params: Promise.resolve({ path: ['commissions', 'comm-1', 'verify'] }),
    })

    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(verifyRes.status).toBe(204)
    expect(verifyRes.headers.get('cache-control')).toBe('no-store')
    expect(verifyRes.headers.get('vary')).toBe('Cookie')
    expect(verifyRes.headers.getSetCookie()).toStrictEqual([
      'guest_session=opaque; Path=/api/v1; HttpOnly; Secure; SameSite=Lax',
    ])
  })

  it('applies Cache-Control: no-store and Vary: Cookie on /demo routes without mutating public catalog caching', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            clientUrl: '/designers/demo-studio',
            designerUrl: '/demo?role=designer',
            nextResetAt: '2026-12-25T00:00:00Z',
          }),
          {
            headers: { 'content-type': 'application/json' },
            status: 200,
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ services: [], workspaceIntakeOpen: true }), {
          status: 200,
          headers: {
            'cache-control': 'public, max-age=60',
            'content-type': 'application/json',
          },
        }),
      )

    const demoReq = new NextRequest('http://localhost:3000/api/v1/demo', { method: 'GET' })
    const demoRes = await GET(demoReq, { params: Promise.resolve({ path: ['demo'] }) })
    expect(demoRes.status).toBe(200)
    expect(demoRes.headers.get('cache-control')).toBe('no-store')
    expect(demoRes.headers.get('vary')).toBe('Cookie')

    const publicReq = new NextRequest(
      'http://localhost:3000/api/v1/public/designers/demo-studio/services',
      { method: 'GET' },
    )
    const publicRes = await GET(publicReq, {
      params: Promise.resolve({ path: ['public', 'designers', 'demo-studio', 'services'] }),
    })
    expect(publicRes.status).toBe(200)
    expect(publicRes.headers.get('cache-control')).toBe('public, max-age=60')
    expect(publicRes.headers.get('vary')).toBeNull()
  })

  it('forwards PUT /designer/commissions/{id}/draft with cookie and enforces no-store + Vary: Cookie', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ revision: 2, terms: { currency: 'IDR' }, validityHours: 72 }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      }),
    )

    const payload = JSON.stringify({
      draftRevision: 1,
      terms: { amount: 450_000, currency: 'IDR' },
      validityHours: 72,
    })
    const req = new NextRequest(
      'http://localhost:3000/api/v1/designer/commissions/20000000-0000-4000-8000-000000000001/draft',
      {
        body: payload,
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          cookie: 'designer_session=abc',
        },
      },
    )

    const res = await PUT(req, {
      params: Promise.resolve({
        path: ['designer', 'commissions', '20000000-0000-4000-8000-000000000001', 'draft'],
      }),
    })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [targetUrl, init] = fetchSpy.mock.calls[0] ?? []
    expect(targetUrl).toBe(
      'http://127.0.0.1:8080/api/v1/designer/commissions/20000000-0000-4000-8000-000000000001/draft',
    )
    expect(init?.method).toBe('PUT')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('vary')).toBe('Cookie')
  })

  it('forwards POST /designer/commissions/{id}/close (204) and 409 capacity_confirmation_required problem payload intact', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'https://beresin.app/problems/capacity',
            capacity: { overlappingHolds: 1, overlappingProjects: 2, softLimit: 2 },
            code: 'capacity_confirmation_required',
            status: 409,
            title: 'Conflict',
          }),
          {
            headers: { 'content-type': 'application/problem+json' },
            status: 409,
          },
        ),
      )

    const closeReq = new NextRequest(
      'http://localhost:3000/api/v1/designer/commissions/20000000-0000-4000-8000-000000000003/close',
      { headers: { cookie: 'designer_session=abc' }, method: 'POST' },
    )
    const closeRes = await POST(closeReq, {
      params: Promise.resolve({
        path: ['designer', 'commissions', '20000000-0000-4000-8000-000000000003', 'close'],
      }),
    })
    expect(closeRes.status).toBe(204)
    expect(closeRes.body).toBeNull()
    expect(closeRes.headers.get('cache-control')).toBe('no-store')
    expect(closeRes.headers.get('vary')).toBe('Cookie')

    const approveReq = new NextRequest(
      'http://localhost:3000/api/v1/designer/commissions/20000000-0000-4000-8000-000000000003/proposal-versions',
      {
        body: JSON.stringify({ confirmOverCapacity: false, draftRevision: 1 }),
        headers: { 'content-type': 'application/json', cookie: 'designer_session=abc' },
        method: 'POST',
      },
    )
    const approveRes = await POST(approveReq, {
      params: Promise.resolve({
        path: [
          'designer',
          'commissions',
          '20000000-0000-4000-8000-000000000003',
          'proposal-versions',
        ],
      }),
    })
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(approveRes.status).toBe(409)
    expect(approveRes.headers.get('cache-control')).toBe('no-store')
    expect(approveRes.headers.get('vary')).toBe('Cookie')
    const problem = (await approveRes.json()) as {
      capacity: { overlappingHolds: number; overlappingProjects: number; softLimit: number }
      code: string
    }
    expect(problem.code).toBe('capacity_confirmation_required')
    expect(problem.capacity).toStrictEqual({
      overlappingHolds: 1,
      overlappingProjects: 2,
      softLimit: 2,
    })
  })
})
