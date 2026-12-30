import { afterEach, describe, expect, it, vi } from 'vitest'

import { createAccountV2Transport, normalizeAccountV2Error } from './account-v2'

describe('account-v2 HTTP transport and error normalization', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends credentials: include and cache: no-store across all v2 auth endpoints', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            accountId: '10000000-0000-4000-8000-000000000001',
            emailVerified: false,
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            returnTo: { fallbackApplied: false, path: '/dashboard' },
            sessionExpiresAt: '2027-01-05T00:00:00Z',
            session: {
              accountId: '10000000-0000-4000-8000-000000000001',
              emailVerified: false,
            },
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))

    const api = createAccountV2Transport({ fetchImpl: fetchMock })

    const session = await api.getSession()
    expect(session.emailVerified).toBe(false)

    const auth = await api.signInWithPassword({
      email: 'client@example.org',
      password: 'password-aman-2027',
      returnTo: '/dashboard',
    })
    expect(auth.returnTo.path).toBe('/dashboard')

    await api.signOut()

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/v2/session',
      expect.objectContaining({ cache: 'no-store', credentials: 'include', method: 'GET' }),
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/v2/session/password',
      expect.objectContaining({ cache: 'no-store', credentials: 'include', method: 'POST' }),
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/api/v2/session',
      expect.objectContaining({ cache: 'no-store', credentials: 'include', method: 'DELETE' }),
    )
  })

  it('decodes HTTP RFC 9457 application/problem+json and Retry-After headers into actionable Indonesian messages', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'verification_token_expired',
            detail: 'This verification link has expired.',
            status: 422,
            title: 'Unprocessable Entity',
          }),
          { headers: { 'content-type': 'application/problem+json' }, status: 422 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'invalid_password_reset_token',
            detail: 'This password reset link is invalid.',
            status: 422,
            title: 'Unprocessable Entity',
          }),
          { headers: { 'content-type': 'application/problem+json' }, status: 422 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'rate_limited',
            detail: 'Too many requests.',
            status: 429,
            title: 'Too Many Requests',
          }),
          {
            status: 429,
            headers: {
              'content-type': 'application/problem+json',
              'retry-after': '42',
            },
          },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 405, statusText: 'Method Not Allowed' }))

    const api = createAccountV2Transport({ fetchImpl: fetchMock })

    const expiredErr = await api
      .confirmEmailVerification({ token: 'tok-expired' })
      .catch(error => normalizeAccountV2Error(error, 'verify_confirm'))
    expect(expiredErr).toMatchObject({
      code: 'verification_token_expired',
      title: 'Link verifikasi sudah kedaluwarsa',
    })

    const invalidResetErr = await api
      .confirmPasswordReset({ newPassword: 'sandi-baru-aman-2027', token: 'tok-wrong' })
      .catch(error => normalizeAccountV2Error(error, 'password_reset_confirm'))
    expect(invalidResetErr).toMatchObject({
      code: 'invalid_password_reset_token',
      title: 'Link reset tidak valid',
    })

    const rateLimitedErr = await api
      .resendEmailVerification()
      .catch(error => normalizeAccountV2Error(error, 'verify_resend'))
    expect(rateLimitedErr).toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 42,
    })

    const signOutMissingErr = await api
      .signOut()
      .catch(error => normalizeAccountV2Error(error, 'sign_out'))
    expect(signOutMissingErr).toMatchObject({
      code: 'sign_out_unavailable',
      status: 405,
    })
  })

  it('distinguishes 503 registration_disabled and email_unavailable from generic upstream outages', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'registration_disabled',
            detail: 'Public password registration is currently disabled.',
            status: 503,
            title: 'Service Unavailable',
          }),
          {
            status: 503,
            headers: {
              'cache-control': 'no-store',
              'content-type': 'application/problem+json',
            },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'about:blank',
            code: 'email_unavailable',
            detail: 'Mail delivery is temporarily unavailable.',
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
            code: 'upstream_unavailable',
            detail: 'Upstream Go API unreachable.',
            status: 503,
            title: 'Service Unavailable',
          }),
          { headers: { 'content-type': 'application/problem+json' }, status: 503 },
        ),
      )

    const api = createAccountV2Transport({ fetchImpl: fetchMock })

    const registrationDisabledErr = await api
      .registerPasswordAccount({
        email: 'client@example.org',
        password: 'password-aman-2027',
      })
      .catch(error => normalizeAccountV2Error(error, 'registration'))
    expect(registrationDisabledErr).toMatchObject({
      code: 'registration_disabled',
      status: 503,
      title: 'Pendaftaran belum dibuka',
      message:
        'Pendaftaran akun baru dengan kata sandi belum dibuka untuk publik saat ini. Jika sudah punya akun, masuk lewat tab Login atau atur ulang kata sandi lewat emailmu.',
    })

    const emailUnavailableErr = await api
      .resendEmailVerification()
      .catch(error => normalizeAccountV2Error(error, 'verify_resend'))
    expect(emailUnavailableErr).toMatchObject({
      code: 'email_unavailable',
      status: 503,
      title: 'Pengiriman email belum tersedia',
    })

    const generic503Err = await api
      .getSession()
      .catch(error => normalizeAccountV2Error(error, 'session'))
    expect(generic503Err).toMatchObject({
      code: 'upstream_unavailable',
      status: 503,
      title: 'Koneksi terganggu',
    })
  })
})
