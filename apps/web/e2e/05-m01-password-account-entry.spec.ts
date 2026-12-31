import type { Page } from '@playwright/test'

import { expect, test } from '@playwright/test'

import { DEMO_DESIGNER_SLUG, DEMO_SERVICES, loadE2EConfig } from './helpers/config'
import { createUniqueRunTag } from './helpers/fixtures'
import { resolveMailpitBaseUrl, waitForAuthEmailLink } from './helpers/mailpit'
import { openIsolatedContext } from './helpers/session'

const config = loadE2EConfig()

const REFLOW_WIDTHS = [1440, 1024, 768, 320] as const

/**
 * Provisional test fixture helper for seeding fictional unverified Accounts.
 *
 * Per M01 Team Lead decision (#71#issuecomment-8209038054) and #152 backend fixture handoff (#145),
 * default `POST /api/v2/accounts` returns `503 registration_disabled` and public registration stays
 * disabled. Real-stack execution provisions disposable unverified fixtures in PostgreSQL (without
 * enabling public registration in production).
 */
async function registerFictionalFixtureAccount(
  email: string,
  password: string,
  returnTo?: string,
): Promise<{ readonly accountId: string }> {
  const response = await fetch(`${config.apiUrl}/api/v2/accounts`, {
    method: 'POST',
    body: JSON.stringify({
      email,
      password,
      ...(returnTo ? { returnTo } : {}),
    }),
    headers: {
      'Content-Type': 'application/json',
      Origin: config.baseUrl,
      'Sec-Fetch-Site': 'same-origin',
    },
  })
  if (response.status !== 201) {
    throw new Error(
      `Failed to seed fictional Account fixture via isolated Go registration fixture (HTTP ${response.status}). Provision a disposable PostgreSQL unverified fixture per #152 handoff while keeping public registration disabled.`,
    )
  }
  const body = (await response.json()) as {
    readonly session: { readonly accountId: string }
  }
  return { accountId: body.session.accountId }
}

async function readSessionStatus(page: Page): Promise<{
  readonly body: { readonly accountId?: string; readonly emailVerified?: boolean } | null
  readonly status: number
}> {
  return page.evaluate(async () => {
    const res = await fetch('/api/v2/session', {
      cache: 'no-store',
      credentials: 'include',
    })
    let body: { readonly accountId?: string; readonly emailVerified?: boolean } | null = null
    try {
      body = (await res.json()) as { readonly accountId?: string; readonly emailVerified?: boolean }
    } catch {
      body = null
    }
    return { body, status: res.status }
  })
}

function attachTokenAndErrorGuards(
  page: Page,
  sensitiveTokens: ReadonlySet<string>,
): {
  readonly consoleErrors: string[]
  readonly pageErrors: string[]
  readonly tokenLeaks: string[]
} {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  const tokenLeaks: string[] = []

  page.on('console', msg => {
    const text = msg.text()
    if (msg.type() === 'error') {
      consoleErrors.push(text)
    }
    for (const token of sensitiveTokens) {
      if (token && text.includes(token)) {
        tokenLeaks.push(`console:${msg.type()}`)
      }
    }
  })

  page.on('pageerror', err => {
    pageErrors.push(err.message)
    for (const token of sensitiveTokens) {
      if (token && err.message.includes(token)) {
        tokenLeaks.push('pageerror')
      }
    }
  })

  return { consoleErrors, pageErrors, tokenLeaks }
}

function extractRawTokenForLeakAssertion(rawUrl: string): string {
  const parsed = new URL(rawUrl)
  const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ''))
  return fragment.get('token')?.trim() ?? ''
}

test.describe('Flow 5: M01.6 Password Account Entry, Verification, Recovery, and Safe Return', () => {
  test('enforces gated registration, single-use verification & reset without auto-login, cross-session revocation, sign-out, safe return, and Brief recovery', async ({
    browser,
  }) => {
    const tag = createUniqueRunTag()
    const email = `m01-client-${tag}@example.org`
    const initialPassword = `Beresin-Sandi-Awal-${tag}`
    const updatedPassword = `Beresin-Sandi-Baru-${tag}`
    const mailpitUrl = resolveMailpitBaseUrl()
    const seenMailIds = new Set<string>()
    const sensitiveTokens = new Set<string>()

    // Seed fictional unverified password Account via real Go router + migrated PostgreSQL
    const fixture = await registerFictionalFixtureAccount(email, initialPassword)
    const initialVerifyMail = await waitForAuthEmailLink({
      expectedPath: '/auth/email-verification',
      mailpitUrl,
      recipient: email,
      seenMessageIds: seenMailIds,
    })
    seenMailIds.add(initialVerifyMail.messageId)
    expect(initialVerifyMail.hasQueryToken).toBe(false)
    sensitiveTokens.add(extractRawTokenForLeakAssertion(initialVerifyMail.url))

    const ctxA = await openIsolatedContext(browser, config.baseUrl)
    const ctxB = await openIsolatedContext(browser, config.baseUrl)
    const ctxC = await openIsolatedContext(browser, config.baseUrl)

    const guardA = attachTokenAndErrorGuards(ctxA.page, sensitiveTokens)
    const guardB = attachTokenAndErrorGuards(ctxB.page, sensitiveTokens)

    try {
      // 1. Gated registration stays closed in Web UI AND default POST /api/v2/accounts returns 503 registration_disabled (#152)
      await ctxA.page.goto('/auth?tab=register')
      await expect(ctxA.page.getByTestId('registration-gated-panel')).toBeVisible()
      await expect(ctxA.page.getByText('Pendaftaran belum dibuka')).toBeVisible()
      const disabledRegRes = await ctxA.page.evaluate(async candidateEmail => {
        const res = await fetch('/api/v2/accounts', {
          cache: 'no-store',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          method: 'POST',
          body: JSON.stringify({
            email: candidateEmail,
            password: 'sandi-fiktif-terlarang-2027',
          }),
        })
        const body = (await res.json().catch(() => null)) as { readonly code?: string } | null
        return {
          cacheControl: res.headers.get('cache-control'),
          code: body?.code ?? null,
          status: res.status,
        }
      }, `disabled-check-${tag}@example.org`)
      expect(disabledRegRes.status).toBe(503)
      expect(disabledRegRes.code).toBe('registration_disabled')
      expect(disabledRegRes.cacheControl).toContain('no-store')

      // 2. Invalid credentials show generic error, then valid sign-in lands on /dashboard
      await ctxA.page.getByRole('button', { name: 'Buka tab Masuk' }).click()
      await ctxA.page.getByLabel(/^Email/i).fill(email)
      await ctxA.page.getByLabel(/^Kata sandi/i).fill('kata-sandi-keliru-1234')
      await ctxA.page.getByRole('button', { name: 'Masuk', exact: true }).click()
      await expect(ctxA.page.getByRole('alert')).toContainText('Email atau kata sandi tidak cocok')

      await ctxA.page.getByLabel(/^Kata sandi/i).fill(initialPassword)
      await ctxA.page.getByRole('button', { name: 'Masuk', exact: true }).click()
      await expect(ctxA.page).toHaveURL(/\/dashboard$/)
      await expect(ctxA.page.getByText('Verifikasi email belum selesai')).toBeVisible()

      // 3. Resend verification from signed-in unverified session
      await ctxA.page.getByRole('link', { name: 'Verifikasi email' }).click()
      await expect(ctxA.page).toHaveURL(/\/auth\/email-verification$/)
      await ctxA.page.getByRole('button', { name: /Kirim ulang tautan verifikasi/i }).click()
      await expect(
        ctxA.page.locator('#main-content').getByText(/Tautan verifikasi baru sudah dikirim/i),
      ).toBeVisible()

      const freshVerifyMail = await waitForAuthEmailLink({
        expectedPath: '/auth/email-verification',
        mailpitUrl,
        recipient: email,
        seenMessageIds: seenMailIds,
      })
      seenMailIds.add(freshVerifyMail.messageId)
      expect(freshVerifyMail.hasQueryToken).toBe(false)
      const freshVerifyToken = extractRawTokenForLeakAssertion(freshVerifyMail.url)
      sensitiveTokens.add(freshVerifyToken)

      // 4. Open verification link in isolated Context B (NO session) -> confirms WITHOUT auto-login
      const verifyTarget = new URL(freshVerifyMail.url)
      await ctxB.page.goto(`${config.baseUrl}${verifyTarget.pathname}${verifyTarget.hash}`)
      await expect(ctxB.page.getByRole('heading', { name: 'Verifikasi selesai' })).toBeVisible()
      await expect(ctxB.page.getByRole('link', { name: 'Masuk ke akun' })).toBeVisible()

      // Assert URL scrubbed & zero token in URL/DOM (boolean check so raw proof never enters Playwright output)
      const currentB = new URL(ctxB.page.url())
      expect(currentB.hash).toBe('')
      expect(currentB.search).toBe('')
      const bodyTextB = (await ctxB.page.locator('body').textContent()) ?? ''
      expect(bodyTextB.includes(freshVerifyToken)).toBe(false)

      // Context B remains unauthenticated (401)
      const sessionB = await readSessionStatus(ctxB.page)
      expect(sessionB.status).toBe(401)

      // Replay of consumed verification token fails with 422
      await ctxB.page.goto(`${config.baseUrl}${verifyTarget.pathname}${verifyTarget.hash}`)
      await expect(
        ctxB.page.getByRole('heading', { name: 'Tautan verifikasi tidak valid' }),
      ).toBeVisible()

      // Per M01 security decision (#71#issuecomment-8209038054, #145#issuecomment-8209097299):
      // verification in Context B (without Context A's session cookie) MUST revoke the
      // pre-existing independent session in Context A so it never inherits verified authority.
      const sessionAAfterVerify = await readSessionStatus(ctxA.page)
      expect(sessionAAfterVerify.status).toBe(401)
      await ctxA.page.goto('/dashboard')
      await expect(
        ctxA.page.getByRole('heading', { name: 'Sesi akunmu sudah habis' }),
      ).toBeVisible()

      // 5. Re-establish two fresh active sessions in Context A and Context C before password reset
      await ctxA.page.goto('/auth')
      await ctxA.page.getByLabel(/^Email/i).fill(email)
      await ctxA.page.getByLabel(/^Kata sandi/i).fill(initialPassword)
      await ctxA.page.getByRole('button', { name: 'Masuk', exact: true }).click()
      await expect(ctxA.page).toHaveURL(/\/dashboard$/)
      const reSignedSessionA = await readSessionStatus(ctxA.page)
      expect(reSignedSessionA.status).toBe(200)
      expect(reSignedSessionA.body?.accountId).toBe(fixture.accountId)
      expect(reSignedSessionA.body?.emailVerified).toBe(true)

      await ctxC.page.goto('/auth')
      await ctxC.page.getByLabel(/^Email/i).fill(email)
      await ctxC.page.getByLabel(/^Kata sandi/i).fill(initialPassword)
      await ctxC.page.getByRole('button', { name: 'Masuk', exact: true }).click()
      await expect(ctxC.page).toHaveURL(/\/dashboard$/)
      expect((await readSessionStatus(ctxC.page)).status).toBe(200)

      // 6. Request password reset from Context B (neutral receipt)
      await ctxB.page.goto('/auth/password-reset')
      await ctxB.page.getByLabel(/^Email/i).fill(email)
      await ctxB.page.getByRole('button', { name: 'Kirim tautan reset' }).click()
      await expect(ctxB.page.getByRole('heading', { name: 'Cek kotak masukmu' })).toBeVisible()

      const resetMail = await waitForAuthEmailLink({
        expectedPath: '/auth/password-reset',
        mailpitUrl,
        recipient: email,
        seenMessageIds: seenMailIds,
      })
      seenMailIds.add(resetMail.messageId)
      expect(resetMail.hasQueryToken).toBe(false)
      const resetToken = extractRawTokenForLeakAssertion(resetMail.url)
      sensitiveTokens.add(resetToken)

      // Wrong-purpose checks: reset token sent to email verification AND verify token sent to password reset
      await ctxB.page.goto(
        `${config.baseUrl}/auth/email-verification#token=${encodeURIComponent(resetToken)}`,
      )
      await expect(
        ctxB.page.getByRole('heading', { name: 'Tautan verifikasi tidak valid' }),
      ).toBeVisible()

      await ctxB.page.goto(
        `${config.baseUrl}/auth/password-reset#token=${encodeURIComponent(freshVerifyToken)}`,
      )
      await ctxB.page.getByLabel(/^Kata sandi baru/i).fill(updatedPassword)
      await ctxB.page.getByLabel(/^Ulangi kata sandi baru/i).fill(updatedPassword)
      await ctxB.page.getByRole('button', { name: 'Simpan kata sandi baru' }).click()
      await expect(
        ctxB.page.getByRole('heading', { name: 'Tautan reset tidak valid' }),
      ).toBeVisible()

      // Confirm password reset in Context B -> revokes ALL sessions without auto-login
      const resetTarget = new URL(resetMail.url)
      await ctxB.page.goto(`${config.baseUrl}${resetTarget.pathname}${resetTarget.hash}`)
      await expect(ctxB.page.getByRole('heading', { name: 'Buat kata sandi baru' })).toBeVisible()

      const scrubbedResetUrl = new URL(ctxB.page.url())
      expect(scrubbedResetUrl.hash).toBe('')
      expect(scrubbedResetUrl.search).toBe('')

      await ctxB.page.getByLabel(/^Kata sandi baru/i).fill(updatedPassword)
      await ctxB.page.getByLabel(/^Ulangi kata sandi baru/i).fill(updatedPassword)
      await ctxB.page.getByRole('button', { name: 'Simpan kata sandi baru' }).click()
      await expect(
        ctxB.page.getByRole('heading', { name: 'Semua sesi aktif sudah dicabut' }),
      ).toBeVisible()

      // Context B stays unauthenticated after reset
      expect((await readSessionStatus(ctxB.page)).status).toBe(401)

      // BOTH pre-existing Context A and Context C are revoked (401 -> Sesi habis)
      expect((await readSessionStatus(ctxA.page)).status).toBe(401)
      await ctxA.page.reload()
      await expect(
        ctxA.page.getByRole('heading', { name: 'Sesi akunmu sudah habis' }),
      ).toBeVisible()

      expect((await readSessionStatus(ctxC.page)).status).toBe(401)
      await ctxC.page.reload()
      await expect(
        ctxC.page.getByRole('heading', { name: 'Sesi akunmu sudah habis' }),
      ).toBeVisible()

      // Replay of consumed password reset token fails
      await ctxB.page.goto(`${config.baseUrl}${resetTarget.pathname}${resetTarget.hash}`)
      await ctxB.page.getByLabel(/^Kata sandi baru/i).fill(`${updatedPassword}-2`)
      await ctxB.page.getByLabel(/^Ulangi kata sandi baru/i).fill(`${updatedPassword}-2`)
      await ctxB.page.getByRole('button', { name: 'Simpan kata sandi baru' }).click()
      await expect(
        ctxB.page.getByRole('heading', { name: 'Tautan reset tidak valid' }),
      ).toBeVisible()

      // Fresh sign-in with updated password lands on original Account
      await ctxB.page.goto('/auth')
      await ctxB.page.getByLabel(/^Email/i).fill(email)
      await ctxB.page.getByLabel(/^Kata sandi/i).fill(updatedPassword)
      await ctxB.page.getByRole('button', { name: 'Masuk', exact: true }).click()
      await expect(ctxB.page).toHaveURL(/\/dashboard$/)
      const freshSessionB = await readSessionStatus(ctxB.page)
      expect(freshSessionB.status).toBe(200)
      expect(freshSessionB.body?.accountId).toBe(fixture.accountId)

      // 7. Safe return fallback for external, malformed, and unauthorized destinations
      for (const unsafeReturn of [
        'https://evil.example/steal',
        '//evil.example/redirect',
        '/workspace/inbox',
      ]) {
        await ctxB.page.goto(`/auth?returnTo=${encodeURIComponent(unsafeReturn)}`)
        await ctxB.page.getByLabel(/^Email/i).fill(email)
        await ctxB.page.getByLabel(/^Kata sandi/i).fill(updatedPassword)
        await ctxB.page.getByRole('button', { name: 'Masuk', exact: true }).click()
        await expect(ctxB.page).toHaveURL(/\/dashboard(?:\?fallback=1)?$/)
      }

      // 8. Allowed Brief return preserves recoverable Brief data without auto-submitting
      const briefPath = `/designers/${DEMO_DESIGNER_SLUG}/services/${DEMO_SERVICES.avatar.slug}/brief`
      const draftDesc = `Poster konser akustik A3 300 DPI dengan palet hangat (${tag}).`
      await ctxB.page.goto(briefPath)
      await ctxB.page.getByLabel(/Nama lengkap/i).fill(`Raka ${tag}`)
      await ctxB.page.getByLabel(/Alamat email/i).fill(email)
      await ctxB.page.getByLabel(/Deskripsi proyek/i).fill(draftDesc)

      await ctxB.page.getByRole('link', { name: 'Masuk akun' }).click()
      await expect(ctxB.page).toHaveURL(/\/auth\?returnTo=/)
      await expect(ctxB.page.getByText('Masuk dulu untuk kirim brief')).toBeVisible()

      await ctxB.page.getByLabel(/^Email/i).fill(email)
      await ctxB.page.getByLabel(/^Kata sandi/i).fill(updatedPassword)
      await ctxB.page.getByRole('button', { name: 'Masuk', exact: true }).click()

      await expect(ctxB.page).toHaveURL(new RegExp(`${briefPath}$`))
      await expect(ctxB.page.getByText('Draf brief dipulihkan')).toBeVisible()
      await expect(ctxB.page.getByLabel(/Deskripsi proyek/i)).toHaveValue(draftDesc)
      await expect(ctxB.page.getByText('Brief Anda telah diterima')).toHaveCount(0)

      // 9. Sign-out via ConfirmDialog calls real DELETE /api/v2/session (#151) and revokes only this session
      await ctxB.page.goto('/dashboard')
      await expect(ctxB.page.getByRole('heading', { name: 'Dashboard klien' })).toBeVisible()
      await ctxB.page.getByRole('button', { name: 'Keluar', exact: true }).click()
      await ctxB.page.getByRole('button', { name: 'Keluar', exact: true }).last().click()
      await expect(ctxB.page).toHaveURL(/\/auth\?reason=signed_out$/)
      expect((await readSessionStatus(ctxB.page)).status).toBe(401)

      // 10. Reflow at 1440, 1024, 768, 320 px under normal & reduced motion (0px horizontal overflow)
      for (const reducedMotion of ['no-preference', 'reduce'] as const) {
        await ctxB.page.emulateMedia({ reducedMotion })
        for (const width of REFLOW_WIDTHS) {
          await ctxB.page.setViewportSize({ height: 844, width })
          for (const route of [
            '/auth',
            '/auth?tab=register',
            '/auth/password-reset',
            '/dashboard',
          ]) {
            await ctxB.page.goto(route)
            const overflow = await ctxB.page.evaluate(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
            )
            expect(
              overflow,
              `Horizontal overflow at ${width}px (${reducedMotion}) on ${route}`,
            ).toBeLessThanOrEqual(0)
          }
        }
      }

      const unexpectedConsoleErrors = [...guardA.consoleErrors, ...guardB.consoleErrors].filter(
        msg => !msg.includes('status of 401') && !msg.includes('status of 422'),
      )
      expect(unexpectedConsoleErrors).toStrictEqual([])
      expect(guardA.tokenLeaks).toStrictEqual([])
      expect(guardB.tokenLeaks).toStrictEqual([])
      expect(guardA.pageErrors).toStrictEqual([])
      expect(guardB.pageErrors).toStrictEqual([])
    } finally {
      await ctxA.context.close()
      await ctxB.context.close()
      await ctxC.context.close()
    }
  })

  test('retains only the presenting same-Account session on verification, revokes other sessions of that Account, and leaves unrelated Accounts untouched', async ({
    browser,
  }) => {
    const tag = createUniqueRunTag()
    const targetEmail = `m01-same-session-${tag}@example.org`
    const targetPassword = `Beresin-Sandi-Target-${tag}`
    const unrelatedEmail = `m01-unrelated-${tag}@example.org`
    const unrelatedPassword = `Beresin-Sandi-Lain-${tag}`
    const mailpitUrl = resolveMailpitBaseUrl()
    const seenMailIds = new Set<string>()
    const sensitiveTokens = new Set<string>()

    // Seed target unverified Account and an unrelated Account via isolated fixture (#152)
    const targetFixture = await registerFictionalFixtureAccount(targetEmail, targetPassword)
    const verifyMail = await waitForAuthEmailLink({
      expectedPath: '/auth/email-verification',
      mailpitUrl,
      recipient: targetEmail,
      seenMessageIds: seenMailIds,
    })
    seenMailIds.add(verifyMail.messageId)
    expect(verifyMail.hasQueryToken).toBe(false)
    const verifyToken = extractRawTokenForLeakAssertion(verifyMail.url)
    sensitiveTokens.add(verifyToken)

    const unrelatedFixture = await registerFictionalFixtureAccount(
      unrelatedEmail,
      unrelatedPassword,
    )

    const presentingCtx = await openIsolatedContext(browser, config.baseUrl)
    const otherSameAccountCtx = await openIsolatedContext(browser, config.baseUrl)
    const unrelatedCtx = await openIsolatedContext(browser, config.baseUrl)

    const guardPresenting = attachTokenAndErrorGuards(presentingCtx.page, sensitiveTokens)
    const guardOther = attachTokenAndErrorGuards(otherSameAccountCtx.page, sensitiveTokens)

    try {
      // Sign in both sessions of target Account and one session of unrelated Account
      for (const [ctx, email, password] of [
        [presentingCtx, targetEmail, targetPassword],
        [otherSameAccountCtx, targetEmail, targetPassword],
        [unrelatedCtx, unrelatedEmail, unrelatedPassword],
      ] as const) {
        await ctx.page.goto('/auth')
        await ctx.page.getByLabel(/^Email/i).fill(email)
        await ctx.page.getByLabel(/^Kata sandi/i).fill(password)
        await ctx.page.getByRole('button', { name: 'Masuk', exact: true }).click()
        await expect(ctx.page).toHaveURL(/\/dashboard$/)
        expect((await readSessionStatus(ctx.page)).status).toBe(200)
      }

      // Redeem verification proof inside presentingCtx (carries valid same-Account session cookie)
      const verifyTarget = new URL(verifyMail.url)
      const confirmResponsePromise = presentingCtx.page.waitForResponse(
        res =>
          res.url().includes('/api/v2/auth/email-verification/confirm') &&
          res.request().method() === 'POST',
      )

      await presentingCtx.page.goto(`${config.baseUrl}${verifyTarget.pathname}${verifyTarget.hash}`)
      const confirmResponse = await confirmResponsePromise
      expect(confirmResponse.status()).toBe(200)
      expect(confirmResponse.headers()['set-cookie']).toBeUndefined()
      const confirmBody = (await confirmResponse.json()) as {
        readonly sessionActive: boolean
        readonly verified: boolean
      }
      expect(confirmBody.verified).toBe(true)
      expect(confirmBody.sessionActive).toBe(true)

      await expect(
        presentingCtx.page.getByRole('heading', { name: 'Verifikasi selesai' }),
      ).toBeVisible()
      await expect(
        presentingCtx.page.getByRole('button', { name: /Buka Dashboard klien/i }),
      ).toBeVisible()

      // Presenting same-Account session remains valid & verified without issuing a new cookie
      const presentingSession = await readSessionStatus(presentingCtx.page)
      expect(presentingSession.status).toBe(200)
      expect(presentingSession.body?.accountId).toBe(targetFixture.accountId)
      expect(presentingSession.body?.emailVerified).toBe(true)

      // Other pre-existing session of the SAME Account is revoked (401 -> Sesi habis)
      const otherSameAccountSession = await readSessionStatus(otherSameAccountCtx.page)
      expect(otherSameAccountSession.status).toBe(401)
      await otherSameAccountCtx.page.reload()
      await expect(
        otherSameAccountCtx.page.getByRole('heading', { name: 'Sesi akunmu sudah habis' }),
      ).toBeVisible()

      // Unrelated Account session remains completely untouched (200)
      const unrelatedSession = await readSessionStatus(unrelatedCtx.page)
      expect(unrelatedSession.status).toBe(200)
      expect(unrelatedSession.body?.accountId).toBe(unrelatedFixture.accountId)

      expect(guardPresenting.tokenLeaks).toStrictEqual([])
      expect(guardOther.tokenLeaks).toStrictEqual([])
      expect(guardPresenting.pageErrors).toStrictEqual([])
      expect(guardOther.pageErrors).toStrictEqual([])
    } finally {
      await presentingCtx.context.close()
      await otherSameAccountCtx.context.close()
      await unrelatedCtx.context.close()
    }
  })
})
