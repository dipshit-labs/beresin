import type { APIRequestContext, Page } from '@playwright/test'

import { expect, test } from '@playwright/test'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { DEMO_DESIGNER_SLUG, DEMO_SERVICES, loadE2EConfig } from './helpers/config'
import { createUniqueRunTag } from './helpers/fixtures'
import { resolveMailpitBaseUrl, waitForAuthEmailLink } from './helpers/mailpit'
import { openIsolatedContext } from './helpers/session'

const config = loadE2EConfig()

const REFLOW_WIDTHS = [1440, 1024, 768, 320] as const
const SEED_COMMAND_TIMEOUT_MS = 60_000
const LOCAL_DB_HOSTS = new Set(['127.0.0.1', '::1', '[::1]', 'localhost'])
const LOCAL_DB_ADDRS = new Set(['127.0.0.1', '::1'])

const GO_ACCOUNT_SEEDER_SOURCE = `package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/argon2"
)

type seedInput struct {
	DatabaseURL string \`json:"databaseUrl"\`
	Email       string \`json:"email"\`
	Password    string \`json:"password"\`
}

type seedOutput struct {
	AccountID string \`json:"accountId"\`
}

func hashPassword(password string) (string, error) {
	if password == "" {
		return "", fmt.Errorf("password must not be empty")
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	const (
		memory      uint32 = 64 * 1024
		iterations  uint32 = 3
		parallelism uint8  = 2
		keyLen      uint32 = 32
	)
	key := argon2.IDKey([]byte(password), salt, iterations, memory, parallelism, keyLen)
	return fmt.Sprintf(
		"$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version,
		memory,
		iterations,
		parallelism,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key),
	), nil
}

func main() {
	var input seedInput
	if err := json.NewDecoder(os.Stdin).Decode(&input); err != nil {
		os.Stderr.WriteString("invalid seed input payload\\n")
		os.Exit(2)
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	if input.DatabaseURL == "" || email == "" || input.Password == "" {
		os.Stderr.WriteString("missing required seed fields\\n")
		os.Exit(2)
	}
	passwordHash, err := hashPassword(input.Password)
	if err != nil {
		os.Stderr.WriteString("failed to derive password hash\\n")
		os.Exit(1)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	conn, err := pgx.Connect(ctx, input.DatabaseURL)
	if err != nil {
		os.Stderr.WriteString("failed to connect to disposable PostgreSQL\\n")
		os.Exit(1)
	}
	defer func() { _ = conn.Close(ctx) }()

	tx, err := conn.Begin(ctx)
	if err != nil {
		os.Stderr.WriteString("failed to start seed transaction\\n")
		os.Exit(1)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	accountID := uuid.New()
	if _, err := tx.Exec(
		ctx,
		\`INSERT INTO accounts (id, email, email_verified) VALUES ($1, $2, FALSE)\`,
		accountID,
		email,
	); err != nil {
		os.Stderr.WriteString("failed to insert fixture account\\n")
		os.Exit(1)
	}
	if _, err := tx.Exec(
		ctx,
		\`INSERT INTO account_password_methods (account_id, password_hash) VALUES ($1, $2)\`,
		accountID,
		passwordHash,
	); err != nil {
		os.Stderr.WriteString("failed to insert fixture password method\\n")
		os.Exit(1)
	}
	if err := tx.Commit(ctx); err != nil {
		os.Stderr.WriteString("failed to commit fixture transaction\\n")
		os.Exit(1)
	}

	if err := json.NewEncoder(os.Stdout).Encode(seedOutput{AccountID: accountID.String()}); err != nil {
		os.Stderr.WriteString("failed to encode seed output\\n")
		os.Exit(1)
	}
}
`

function isAllowedLocalPgHostEntry(entry: string): boolean {
  const normalized = entry.trim().toLowerCase()
  return normalized.length > 0 && (LOCAL_DB_HOSTS.has(normalized) || normalized.startsWith('/'))
}

function isAllowedLocalPgAddrEntry(entry: string): boolean {
  return LOCAL_DB_ADDRS.has(entry.trim().toLowerCase())
}

function resolveDisposableDatabaseUrl(): string {
  const raw = process.env.E2E_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim() || ''
  if (!raw) {
    throw new Error(
      'Set E2E_DATABASE_URL or DATABASE_URL pointing to a local disposable PostgreSQL database to seed M01.6 fixtures while public password registration remains disabled (#152).',
    )
  }

  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error('E2E_DATABASE_URL / DATABASE_URL is not a valid PostgreSQL connection URL.')
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(
      'E2E_DATABASE_URL / DATABASE_URL must use the postgres:// or postgresql:// scheme.',
    )
  }

  const host = parsed.hostname.toLowerCase()
  const hostParamEntries = parsed.searchParams
    .getAll('host')
    .flatMap(value => value.split(','))
    .map(value => value.trim())
  const hostAddrEntries = parsed.searchParams
    .getAll('hostaddr')
    .flatMap(value => value.split(','))
    .map(value => value.trim())

  const authorityOk = host === '' ? hostParamEntries.length > 0 : LOCAL_DB_HOSTS.has(host)
  const hostParamsOk = hostParamEntries.every(isAllowedLocalPgHostEntry)
  const hostAddrsOk = hostAddrEntries.every(isAllowedLocalPgAddrEntry)

  if (!authorityOk || !hostParamsOk || !hostAddrsOk) {
    throw new Error(
      'Refusing to seed fictional Account fixtures into a non-local PostgreSQL host. Point E2E_DATABASE_URL / DATABASE_URL at a disposable local database.',
    )
  }

  return raw
}

function resolveApiModuleDir(): string {
  const specDir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(specDir, '../../api'),
    path.resolve(process.cwd(), '../api'),
    path.resolve(process.cwd(), 'apps/api'),
  ]
  const matched = candidates.find(candidate => existsSync(path.join(candidate, 'go.mod')))
  if (!matched) {
    throw new Error('Unable to locate apps/api/go.mod for disposable PostgreSQL Account seeding.')
  }
  return matched
}

async function runGoAccountSeeder(
  scriptPath: string,
  payload: { readonly databaseUrl: string; readonly email: string; readonly password: string },
): Promise<{ readonly accountId: string }> {
  const apiDir = resolveApiModuleDir()

  return new Promise((resolve, reject) => {
    const child = spawn('go', ['run', '-mod=readonly', scriptPath], {
      cwd: apiDir,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let stdout = ''
    let stderr = ''
    let timedOut = false

    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, SEED_COMMAND_TIMEOUT_MS)

    child.stdin.on('error', () => {
      // Ignore EPIPE when Go exits before reading stdin; close/error handlers settle the promise.
    })

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => {
      stdout += String(chunk)
    })
    child.stderr.on('data', chunk => {
      stderr += String(chunk)
    })

    child.on('error', () => {
      clearTimeout(timer)
      reject(
        new Error(
          'Failed to launch Go toolchain for disposable PostgreSQL Account fixture seeding (#152).',
        ),
      )
    })

    child.on('close', code => {
      clearTimeout(timer)
      if (timedOut) {
        reject(new Error('Timed out while seeding fictional Account fixture into PostgreSQL.'))
        return
      }
      if (code !== 0) {
        const sanitizedLine = stderr
          .split(/\r?\n/)
          .map(line => line.trim())
          .find(
            line =>
              line.startsWith('failed ') ||
              line.startsWith('invalid ') ||
              line.startsWith('missing ') ||
              (line.startsWith('go: ') &&
                !line.includes(payload.databaseUrl) &&
                !line.includes(payload.password)),
          )
        const reason = sanitizedLine ? ` (${sanitizedLine})` : ''
        reject(
          new Error(
            `Failed to seed fictional unverified Account into disposable PostgreSQL (exit ${code ?? 'unknown'})${reason}.`,
          ),
        )
        return
      }

      try {
        const parsed = JSON.parse(stdout.trim()) as { readonly accountId?: string }
        if (!parsed.accountId) {
          reject(new Error('Disposable PostgreSQL seeder did not return an accountId.'))
          return
        }
        resolve({ accountId: parsed.accountId })
      } catch {
        reject(new Error('Failed to parse disposable PostgreSQL seeder output.'))
      }
    })

    // Pass credentials and connection string strictly over stdin (never argv or shell)
    child.stdin.end(JSON.stringify(payload))
  })
}

/**
 * Seeds a fictional unverified password Account directly into disposable PostgreSQL (`accounts` +
 * `account_password_methods`) using Argon2id PHC hashing matching `apps/api/internal/auth`, keeping
 * `POST /api/v2/accounts` closed (`503 registration_disabled`) per M01 #71 and #152 handoff.
 */
async function seedFictionalUnverifiedAccount(
  email: string,
  password: string,
): Promise<{ readonly accountId: string }> {
  const databaseUrl = resolveDisposableDatabaseUrl()
  const tempDir = await mkdtemp(path.join(tmpdir(), 'beresin-e2e-account-seed-'))
  const scriptPath = path.join(tempDir, 'main.go')
  try {
    await writeFile(scriptPath, GO_ACCOUNT_SEEDER_SOURCE, 'utf8')
    return await runGoAccountSeeder(scriptPath, { databaseUrl, email, password })
  } finally {
    await rm(tempDir, { force: true, recursive: true })
  }
}

async function assertRegistrationGateClosed(
  request: APIRequestContext,
  emails: readonly string[],
): Promise<void> {
  // Cross-origin check runs before the disabled registration gate (#152 / #166)
  const crossOriginRes = await request.post(`${config.baseUrl}/api/v2/accounts`, {
    data: {
      email: emails[0],
      password: 'sandi-fiktif-terlarang-2027',
    },
    headers: {
      Origin: 'https://evil.example',
      'Sec-Fetch-Site': 'cross-site',
    },
  })
  expect(crossOriginRes.status()).toBe(403)
  expect(crossOriginRes.headers()['cache-control']).toContain('no-store')
  expect(crossOriginRes.headers()['set-cookie']).toBeUndefined()
  const crossOriginBody = (await crossOriginRes.json().catch(() => null)) as {
    readonly code?: string
  } | null
  expect(crossOriginBody?.code).toBe('cross_origin_forbidden')

  // Same-origin new and reserved addresses both return identical 503 registration_disabled
  for (const candidateEmail of emails) {
    const res = await request.post(`${config.baseUrl}/api/v2/accounts`, {
      data: {
        email: candidateEmail,
        password: 'sandi-fiktif-terlarang-2027',
      },
      headers: {
        Origin: config.baseUrl,
        'Sec-Fetch-Site': 'same-origin',
      },
    })
    expect(res.status()).toBe(503)
    expect(res.headers()['cache-control']).toContain('no-store')
    expect(res.headers()['set-cookie']).toBeUndefined()
    const body = (await res.json().catch(() => null)) as { readonly code?: string } | null
    expect(body?.code).toBe('registration_disabled')
  }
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

async function resendAndCaptureVerificationMail(options: {
  readonly mailpitUrl: string
  readonly page: Page
  readonly recipient: string
  readonly seenMailIds: Set<string>
  readonly sensitiveTokens: Set<string>
}): Promise<{ readonly token: string; readonly url: string }> {
  await options.page.getByRole('link', { name: 'Verifikasi email' }).click()
  await expect(options.page).toHaveURL(/\/auth\/email-verification$/)
  await options.page.getByRole('button', { name: /Kirim ulang tautan verifikasi/i }).click()
  await expect(
    options.page.locator('#main-content').getByText(/Tautan verifikasi baru sudah dikirim/i),
  ).toBeVisible()

  const verifyMail = await waitForAuthEmailLink({
    expectedPath: '/auth/email-verification',
    mailpitUrl: options.mailpitUrl,
    recipient: options.recipient,
    seenMessageIds: options.seenMailIds,
  })
  options.seenMailIds.add(verifyMail.messageId)
  expect(verifyMail.hasQueryToken).toBe(false)
  const token = extractRawTokenForLeakAssertion(verifyMail.url)
  options.sensitiveTokens.add(token)
  return { token, url: verifyMail.url }
}

async function assertUrlScrubbedAndTokenAbsent(page: Page, rawToken: string): Promise<void> {
  const current = new URL(page.url())
  expect(current.hash).toBe('')
  expect(current.search).toBe('')
  const bodyText = (await page.locator('body').textContent()) ?? ''
  expect(bodyText.includes(rawToken)).toBe(false)
}

test.describe('Flow 5: M01.6 Password Account Entry, Verification, Recovery, and Safe Return', () => {
  test('enforces gated registration, single-use verification & reset without auto-login, cross-session revocation, sign-out, safe return, and Brief recovery', async ({
    browser,
    request,
  }) => {
    const tag = createUniqueRunTag()
    const email = `m01-client-${tag}@example.org`
    const initialPassword = `Beresin-Sandi-Awal-${tag}`
    const updatedPassword = `Beresin-Sandi-Baru-${tag}`
    const mailpitUrl = resolveMailpitBaseUrl()
    const seenMailIds = new Set<string>()
    const sensitiveTokens = new Set<string>()

    // Seed fictional unverified password Account directly into disposable PostgreSQL (#152)
    const fixture = await seedFictionalUnverifiedAccount(email, initialPassword)

    const ctxA = await openIsolatedContext(browser, config.baseUrl)
    const ctxB = await openIsolatedContext(browser, config.baseUrl)
    const ctxC = await openIsolatedContext(browser, config.baseUrl)

    const guardA = attachTokenAndErrorGuards(ctxA.page, sensitiveTokens)
    const guardB = attachTokenAndErrorGuards(ctxB.page, sensitiveTokens)

    try {
      // 1. Gated registration stays closed in Web UI AND real /api/v2/accounts enforces #152 gate via Playwright request API
      await ctxA.page.goto('/auth?tab=register')
      await expect(ctxA.page.getByTestId('registration-gated-panel')).toBeVisible()
      await expect(ctxA.page.getByText('Pendaftaran belum dibuka')).toBeVisible()
      await assertRegistrationGateClosed(request, [`disabled-check-${tag}@example.org`, email])

      // 2. Invalid credentials show generic error, then valid sign-in lands on /dashboard
      await ctxA.page.getByRole('button', { name: 'Buka tab Masuk' }).click()
      await ctxA.page.getByLabel(/^Email/i).fill(email)
      await ctxA.page.getByLabel(/^Kata sandi/i).fill('kata-sandi-keliru-1234')
      await ctxA.page.getByRole('button', { name: 'Masuk', exact: true }).click()
      await expect(ctxA.page.locator('#main-content').getByRole('alert')).toContainText(
        'Email atau kata sandi tidak cocok',
      )

      await ctxA.page.getByLabel(/^Kata sandi/i).fill(initialPassword)
      await ctxA.page.getByRole('button', { name: 'Masuk', exact: true }).click()
      await expect(ctxA.page).toHaveURL(/\/dashboard$/)
      await expect(ctxA.page.getByText('Verifikasi email belum selesai')).toBeVisible()

      // 3. Resend verification from signed-in unverified session to deliver fresh Mailpit link
      const { token: freshVerifyToken, url: freshVerifyUrl } =
        await resendAndCaptureVerificationMail({
          mailpitUrl,
          page: ctxA.page,
          recipient: email,
          seenMailIds,
          sensitiveTokens,
        })

      // 4. Open verification link in isolated Context B (NO session) -> confirms WITHOUT auto-login
      const verifyTarget = new URL(freshVerifyUrl)
      await ctxB.page.goto(`${config.baseUrl}${verifyTarget.pathname}${verifyTarget.hash}`)
      await expect(ctxB.page.getByRole('heading', { name: 'Verifikasi selesai' })).toBeVisible()
      await expect(ctxB.page.getByRole('link', { name: 'Masuk ke akun' })).toBeVisible()

      // Assert URL scrubbed & zero token in URL/DOM (boolean check so raw proof never enters Playwright output)
      await assertUrlScrubbedAndTokenAbsent(ctxB.page, freshVerifyToken)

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
      await expect(ctxB.page.getByText('Kembali ke draf brief setelah masuk')).toBeVisible()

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
      const reflowRoutes = [
        { heading: 'Masuk ke Beresin', route: '/auth' },
        { heading: 'Daftar akun Beresin', route: '/auth?tab=register' },
        { heading: 'Atur ulang kata sandi', route: '/auth/password-reset' },
        { heading: 'Sesi akunmu sudah habis', route: '/dashboard' },
      ] as const
      for (const reducedMotion of ['no-preference', 'reduce'] as const) {
        await ctxB.page.emulateMedia({ reducedMotion })
        for (const width of REFLOW_WIDTHS) {
          await ctxB.page.setViewportSize({ height: 844, width })
          for (const { heading, route } of reflowRoutes) {
            await ctxB.page.goto(route)
            await expect(ctxB.page.getByRole('heading', { name: heading })).toBeVisible()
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

    // Seed target unverified Account and an unrelated Account directly into disposable PostgreSQL (#152)
    const targetFixture = await seedFictionalUnverifiedAccount(targetEmail, targetPassword)
    const unrelatedFixture = await seedFictionalUnverifiedAccount(unrelatedEmail, unrelatedPassword)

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

      // Trigger verification resend via /auth/email-verification from presentingCtx to deliver Mailpit link
      const { token: verifyToken, url: verifyUrl } = await resendAndCaptureVerificationMail({
        mailpitUrl,
        page: presentingCtx.page,
        recipient: targetEmail,
        seenMailIds,
        sensitiveTokens,
      })

      // Redeem verification proof inside presentingCtx (carries valid same-Account session cookie)
      const verifyTarget = new URL(verifyUrl)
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

      // Verify URL scrubbed & zero token in URL/DOM via sanitized boolean assertion
      await assertUrlScrubbedAndTokenAbsent(presentingCtx.page, verifyToken)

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
