import { describe, expect, it } from 'vitest'

import {
  DASHBOARD_PATH,
  extractAndScrubUrlToken,
  isValidAccountEmail,
  parseBriefReturnPath,
  resolveSafeReturnPath,
  validateNewPasswordPolicy,
} from './account-return'

describe('account-return helpers', () => {
  it('allows valid public and private in-app destinations and falls back to /dashboard for external, malformed, or disallowed routes', () => {
    expect(resolveSafeReturnPath('/dashboard')).toStrictEqual({
      fallbackApplied: false,
      path: DASHBOARD_PATH,
    })
    expect(resolveSafeReturnPath('/designers/demo-studio')).toStrictEqual({
      fallbackApplied: false,
      path: '/designers/demo-studio',
    })
    expect(resolveSafeReturnPath('/designers/demo-studio/services/poster-acara')).toStrictEqual({
      fallbackApplied: false,
      path: '/designers/demo-studio/services/poster-acara',
    })
    expect(
      resolveSafeReturnPath('/designers/demo-studio/services/poster-acara/brief'),
    ).toStrictEqual({
      fallbackApplied: false,
      path: '/designers/demo-studio/services/poster-acara/brief',
    })
    expect(
      resolveSafeReturnPath('/commissions/20000000-0000-4000-8000-000000000001'),
    ).toStrictEqual({
      fallbackApplied: false,
      path: '/commissions/20000000-0000-4000-8000-000000000001',
    })
    expect(resolveSafeReturnPath('/workspace/inbox')).toStrictEqual({
      fallbackApplied: false,
      path: '/workspace/inbox',
    })

    // Unauthenticated / non-private mode blocks private routes
    expect(resolveSafeReturnPath('/workspace/inbox', { allowPrivate: false })).toStrictEqual({
      fallbackApplied: true,
      path: DASHBOARD_PATH,
    })
    expect(
      resolveSafeReturnPath('/commissions/20000000-0000-4000-8000-000000000001', {
        allowPrivate: false,
      }),
    ).toStrictEqual({
      fallbackApplied: true,
      path: DASHBOARD_PATH,
    })

    const unsafeDestinations = [
      'https://evil.example/phish',
      'http://localhost:3000/dashboard',
      '//evil.example/dashboard',
      'javascript:alert(1)',
      '/designers/demo-studio/../workspace',
      '/designers/demo-studio?token=secret',
      '/designers/demo-studio#token=secret',
      '/workspace/unknown-section',
      '/commissions/not-a-uuid',
      '/auth/password-reset',
      '/\\evil.example',
    ]
    for (const candidate of unsafeDestinations) {
      expect(resolveSafeReturnPath(candidate)).toStrictEqual({
        fallbackApplied: true,
        path: DASHBOARD_PATH,
      })
    }
  })

  it('parses public Brief return paths only for valid Brief routes', () => {
    expect(
      parseBriefReturnPath('/designers/demo-studio/services/poster-acara/brief'),
    ).toStrictEqual({
      designerSlug: 'demo-studio',
      serviceSlug: 'poster-acara',
    })
    expect(parseBriefReturnPath('/designers/demo-studio/services/poster-acara')).toBeNull()
    expect(parseBriefReturnPath('https://evil.example/brief')).toBeNull()
  })

  it('enforces OpenAPI NewPassword policy (12 to 128 chars, no control chars, non-whitespace before line separator)', () => {
    expect(validateNewPasswordPolicy('sandi-aman-2027')).toBeNull()
    expect(validateNewPasswordPolicy('é'.repeat(128))).toBeNull()

    expect(validateNewPasswordPolicy('terlalu-11x')).not.toBeNull()
    expect(validateNewPasswordPolicy('x'.repeat(129))).not.toBeNull()
    expect(validateNewPasswordPolicy('            ')).not.toBeNull()
    expect(validateNewPasswordPolicy('\u00A0'.repeat(12))).not.toBeNull()
    expect(validateNewPasswordPolicy('visible\u0085password')).not.toBeNull()
    expect(validateNewPasswordPolicy('    \u2028password1234')).not.toBeNull()
  })

  it('validates account emails safely and matches Go validAccountEmail syntax', () => {
    expect(isValidAccountEmail('nadia@studio.id')).toBe(true)
    expect(isValidAccountEmail('nala\u00A0studio@example.org')).toBe(true)
    expect(isValidAccountEmail('not-an-email')).toBe(false)
    expect(isValidAccountEmail('a@b')).toBe(false)
    expect(isValidAccountEmail('a@.studio.id')).toBe(false)
    expect(isValidAccountEmail('a@studio.id.')).toBe(false)
    expect(isValidAccountEmail('has space@studio.id')).toBe(false)
    expect(isValidAccountEmail('has\ttab@studio.id')).toBe(false)
  })

  it('returns none safely when window is unavailable', () => {
    expect(extractAndScrubUrlToken()).toStrictEqual({
      queryTokenRejected: false,
      returnTo: null,
      source: 'none',
      token: null,
    })
  })
})
