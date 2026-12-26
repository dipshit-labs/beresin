import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'

import { expect } from '@playwright/test'

import { DEMO_DESIGNER_SLUG, formatJakartaDateOffset } from './config'

export interface IsolatedPageHandle {
  readonly context: BrowserContext
  readonly page: Page
}

export async function openIsolatedContext(
  browser: Browser,
  baseUrl: string,
): Promise<IsolatedPageHandle> {
  const context = await browser.newContext({
    baseURL: baseUrl,
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    viewport: { height: 800, width: 1280 },
  })
  const page = await context.newPage()
  return { context, page }
}

/**
 * Select an option from Beresin's `@base-ui/react/select` wrapper using accessibility roles.
 */
export async function selectBaseUiOption(
  scope: Page | Locator,
  triggerName: string | RegExp,
  optionName: string | RegExp,
): Promise<void> {
  const trigger = scope.getByRole('combobox', { name: triggerName })
  await expect(trigger).toBeVisible()
  await trigger.click()

  const page = 'page' in scope ? scope.page() : scope
  const option = page.getByRole('option', {
    name: optionName,
    exact: typeof optionName === 'string',
  })
  await expect(option).toBeVisible()
  await option.click()
}

/**
 * Enter the isolated Designer demo Workspace through the real `/demo` launcher without signup.
 */
export async function enterDesignerDemoSession(page: Page): Promise<void> {
  await page.goto('/demo')
  await expect(page.getByRole('heading', { name: 'Peluncur Demo Beresin' })).toBeVisible()

  const enterButton = page.getByRole('button', { name: 'Masuk sebagai Desainer demo', exact: true })
  await expect(enterButton).toBeVisible()
  await enterButton.click()

  await expect(page).toHaveURL(/\/workspace\/inbox(?:\?|$)/)
  await expect(page.getByRole('heading', { name: 'Kotak Masuk' })).toBeVisible()
}

export interface ExtractedMagicLink {
  readonly commissionId: string
  readonly sanitizedPath: string
  readonly tokenTransport: 'fragment' | 'query'
}

const COMMISSION_ID_PATH_PATTERN = /\/commissions\/([^/?#]+)/

/**
 * Inspect the Guest Client magic link rendered in the demo email helper banner. Supports both
 * canonical `#token=` URL fragments and `?token=` query fallbacks without exposing or returning the
 * raw verification token.
 */
export async function extractMagicLinkFromDemoBanner(
  page: Page,
  baseUrl: string,
): Promise<ExtractedMagicLink> {
  const banner = page.getByRole('complementary', { name: 'Tautan verifikasi mode demo' })
  try {
    await expect(banner).toBeVisible({ timeout: 15_000 })
  } catch {
    throw new Error(
      'Demo verification helper banner did not render after Brief submission. Ensure the Go API runs with DEMO_VERIFICATION_BY_EMAIL=false (inline demo helper mode) for Issue #24 smoke tests.',
    )
  }

  const verifyLink = banner.getByRole('link', { name: /Buka tautan verifikasi/i })
  await expect(verifyLink).toBeVisible()

  const href = await verifyLink.getAttribute('href')
  if (!href) {
    throw new Error('Demo verification helper banner link is missing an href attribute.')
  }

  const parsed = new URL(href, baseUrl)
  const fragmentToken = new URLSearchParams(parsed.hash.slice(1)).get('token')?.trim() ?? ''
  const queryToken = parsed.searchParams.get('token')?.trim() ?? ''

  let tokenTransport: 'fragment' | 'query'
  if (fragmentToken.length > 0) {
    tokenTransport = 'fragment'
  } else if (queryToken.length > 0) {
    tokenTransport = 'query'
  } else {
    throw new Error(
      `Demo verification link at ${parsed.pathname} did not contain a #token= fragment or ?token= query parameter.`,
    )
  }

  const pathMatch = COMMISSION_ID_PATH_PATTERN.exec(parsed.pathname)
  const commissionId = pathMatch?.[1] ?? parsed.searchParams.get('commissionId')?.trim() ?? ''
  if (!commissionId) {
    throw new Error(
      `Could not determine commissionId from demo verification path ${parsed.pathname}.`,
    )
  }

  return {
    commissionId,
    sanitizedPath: parsed.pathname,
    tokenTransport,
  }
}

/**
 * Redeem the Guest Client magic link by clicking the demo helper banner link directly inside an
 * isolated browser context (avoiding passing raw token URLs into `page.goto()`), confirm the token
 * is scrubbed from the address bar, and verify that the private Commission portal loads cleanly.
 */
export async function verifyAndOpenGuestPortal(
  guestPage: Page,
  magicLink: ExtractedMagicLink,
): Promise<void> {
  const banner = guestPage.getByRole('complementary', { name: 'Tautan verifikasi mode demo' })
  const verifyLink = banner.getByRole('link', { name: /Buka tautan verifikasi/i })
  await expect(verifyLink).toBeVisible()
  await verifyLink.click()

  const expectedPath = `/commissions/${magicLink.commissionId}`
  await expect
    .poll(
      () => {
        const current = new URL(guestPage.url())
        const hasFragmentToken = new URLSearchParams(current.hash.slice(1)).has('token')
        const hasQueryToken = current.searchParams.has('token')
        return {
          hasToken: hasFragmentToken || hasQueryToken,
          pathname: current.pathname,
        }
      },
      {
        message: `Expected guest verification to scrub token and land on ${expectedPath}`,
        timeout: 20_000,
      },
    )
    .toEqual({ hasToken: false, pathname: expectedPath })

  await expect(guestPage.getByText('Ringkasan Komisi')).toBeVisible({ timeout: 20_000 })
  await expect(guestPage.getByText('Verifikasi diperlukan untuk membuka portal ini')).toHaveCount(0)
}

export interface BriefSubmissionInput {
  readonly budgetAmount?: string
  readonly clientEmail: string
  readonly clientName: string
  readonly description: string
  readonly preferredDeadline?: string
  readonly serviceSlug: string
  readonly singleChoiceAnswer?: {
    readonly option: string
    readonly questionPrompt: string | RegExp
  }
}

export async function submitPublicBriefAndExtractMagicLink(
  guestPage: Page,
  baseUrl: string,
  input: BriefSubmissionInput,
): Promise<ExtractedMagicLink> {
  await guestPage.goto(`/designers/${DEMO_DESIGNER_SLUG}/services/${input.serviceSlug}/brief`)
  await expect(guestPage.getByRole('button', { name: 'Kirim brief' })).toBeVisible()

  await guestPage.getByLabel(/Nama lengkap/i).fill(input.clientName)
  await guestPage.getByLabel(/Alamat email/i).fill(input.clientEmail)
  await guestPage.getByLabel(/Deskripsi proyek/i).fill(input.description)

  if (input.preferredDeadline) {
    await guestPage.getByLabel(/Tenggat waktu pilihan/i).fill(input.preferredDeadline)
  }
  if (input.budgetAmount) {
    await guestPage.getByLabel(/Anggaran pilihan/i).fill(input.budgetAmount)
  }
  if (input.singleChoiceAnswer) {
    await selectBaseUiOption(
      guestPage,
      input.singleChoiceAnswer.questionPrompt,
      input.singleChoiceAnswer.option,
    )
  }

  await guestPage.getByRole('button', { name: 'Kirim brief' }).click()

  await expect(guestPage.getByRole('heading', { name: 'Brief Anda telah diterima' })).toBeVisible({
    timeout: 20_000,
  })
  await expect(guestPage.getByText('Belum menjadi pemesanan resmi')).toBeVisible()

  return extractMagicLinkFromDemoBanner(guestPage, baseUrl)
}

export type SettledAgentStatus = 'Completed' | 'Failed' | 'WaitingClarification'

const AGENT_STATUS_TEXT_MAP: readonly {
  readonly label: string
  readonly status: SettledAgentStatus
}[] = [
  { label: 'Analisis selesai', status: 'Completed' },
  { label: 'Menunggu klarifikasi', status: 'WaitingClarification' },
  { label: 'Analisis gagal', status: 'Failed' },
]

export interface WaitForAgentStatusOptions {
  readonly allowedStatuses?: readonly SettledAgentStatus[]
}

const DEFAULT_SETTLED_AGENT_STATUSES: readonly SettledAgentStatus[] = [
  'Completed',
  'WaitingClarification',
  'Failed',
]

/**
 * Observe the Commission detail page's built-in 2-second live polling until the Commission Agent
 * reaches one of the allowed settled statuses (by default `Completed`, `WaitingClarification`, or
 * `Failed`). Pass `allowedStatuses: ['Completed', 'Failed']` after a Clarification reply so a
 * briefly stale `Menunggu klarifikasi` badge cannot short-circuit polling before refresh settles.
 */
export async function waitForLiveAgentSettledStatus(
  designerPage: Page,
  timeoutMs: number,
  options: WaitForAgentStatusOptions = {},
): Promise<SettledAgentStatus> {
  const allowedStatuses = options.allowedStatuses ?? DEFAULT_SETTLED_AGENT_STATUSES
  const allowedSet = new Set<SettledAgentStatus>(allowedStatuses)
  const candidates = AGENT_STATUS_TEXT_MAP.filter(item => allowedSet.has(item.status))

  const activityCard = designerPage
    .locator('section, div')
    .filter({ has: designerPage.getByText('Aktivitas Commission Agent', { exact: true }) })
    .first()
  await expect(activityCard).toBeVisible()

  let observedStatus: SettledAgentStatus | null = null

  await expect
    .poll(
      async () => {
        for (const candidate of candidates) {
          const badge = designerPage.getByText(candidate.label, { exact: true }).first()
          if (await badge.isVisible()) {
            observedStatus = candidate.status
            return candidate.status
          }
        }
        return 'Active'
      },
      {
        intervals: [1000, 2000],
        message: `Timed out waiting for Commission Agent 2-second live polling to reach ${allowedStatuses.join(', ')}. Verify apps/agent worker is running.`,
        timeout: timeoutMs,
      },
    )
    .not.toBe('Active')

  if (!observedStatus) {
    throw new Error('Commission Agent polling completed without a recognized status badge.')
  }
  return observedStatus
}

export interface CapacitySoftLimitSnapshot {
  readonly enabled: boolean
  readonly softLimit: number | null
}

export interface SetCapacitySoftLimitOptions {
  readonly onSnapshotCaptured?: (snapshot: CapacitySoftLimitSnapshot) => void
}

export interface RestoreCapacitySoftLimitOptions {
  readonly expectedAppliedLimit?: number
}

export type RestoreCapacitySoftLimitResult =
  | { readonly status: 'restored' }
  | { readonly status: 'unchanged' }
  | { readonly observed: CapacitySoftLimitSnapshot; readonly status: 'skipped_external_change' }

function parsePositiveCapacityLimit(rawValue: string): number | null {
  const parsed = Number.parseInt(rawValue.trim(), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function isOnWorkspaceSettingsPage(page: Page): boolean {
  try {
    return new URL(page.url()).pathname.endsWith('/workspace/settings')
  } catch {
    return false
  }
}

async function inspectWorkspaceCapacitySoftLimit(
  designerPage: Page,
): Promise<CapacitySoftLimitSnapshot> {
  const toggle = designerPage.getByRole('switch', {
    name: /Aktifkan peringatan batas kapasitas/i,
  })
  await expect(toggle).toBeVisible()

  const limitInput = designerPage.locator('input[name="capacitySoftLimit"]')
  const wasEnabled = await limitInput.isVisible()
  const previousLimit = wasEnabled
    ? parsePositiveCapacityLimit(await limitInput.inputValue())
    : null
  return {
    enabled: wasEnabled,
    softLimit: previousLimit,
  }
}

/**
 * Read the current Workspace `capacitySoftLimit` setting from `/workspace/settings` without
 * mutating it, so callers can persist the restoration snapshot before attempting an update.
 */
export async function readWorkspaceCapacitySoftLimit(
  designerPage: Page,
): Promise<CapacitySoftLimitSnapshot> {
  await designerPage.goto('/workspace/settings')
  await expect(designerPage.getByRole('heading', { name: 'Pengaturan Ruang Kerja' })).toBeVisible()
  return inspectWorkspaceCapacitySoftLimit(designerPage)
}

/**
 * Read the current Workspace `capacitySoftLimit` setting and update it to the target positive
 * integer through `/workspace/settings`, notifying `onSnapshotCaptured` before saving and returning
 * the previous snapshot for safe restoration.
 */
export async function setWorkspaceCapacitySoftLimit(
  designerPage: Page,
  softLimit: number,
  options: SetCapacitySoftLimitOptions = {},
): Promise<CapacitySoftLimitSnapshot> {
  if (!isOnWorkspaceSettingsPage(designerPage)) {
    await designerPage.goto('/workspace/settings')
  }
  await expect(designerPage.getByRole('heading', { name: 'Pengaturan Ruang Kerja' })).toBeVisible()

  const toggle = designerPage.getByRole('switch', {
    name: /Aktifkan peringatan batas kapasitas/i,
  })
  const limitInput = designerPage.locator('input[name="capacitySoftLimit"]')
  const previousSnapshot = await inspectWorkspaceCapacitySoftLimit(designerPage)
  options.onSnapshotCaptured?.(previousSnapshot)

  if (!previousSnapshot.enabled) {
    await toggle.click()
    await expect(limitInput).toBeVisible()
  }

  const targetValue = String(softLimit)
  const currentValue = (await limitInput.inputValue()).trim()
  if (!previousSnapshot.enabled || currentValue !== targetValue) {
    await limitInput.fill(targetValue)
    await designerPage.getByRole('button', { name: 'Simpan pengaturan' }).click()
    await expect(designerPage.getByText('Pengaturan ruang kerja tersimpan')).toBeVisible({
      timeout: 15_000,
    })
  }

  return previousSnapshot
}

/**
 * Restore the Workspace `capacitySoftLimit` back to a previously captured snapshot. When
 * `expectedAppliedLimit` is provided, skips overwriting if the current persisted value no longer
 * matches what this test applied (e.g., if another Designer saved a different limit).
 */
export async function restoreWorkspaceCapacitySoftLimit(
  designerPage: Page,
  previous: CapacitySoftLimitSnapshot,
  options: RestoreCapacitySoftLimitOptions = {},
): Promise<RestoreCapacitySoftLimitResult> {
  await designerPage.goto('/workspace/settings')
  await expect(designerPage.getByRole('heading', { name: 'Pengaturan Ruang Kerja' })).toBeVisible()

  const toggle = designerPage.getByRole('switch', {
    name: /Aktifkan peringatan batas kapasitas/i,
  })
  const limitInput = designerPage.locator('input[name="capacitySoftLimit"]')
  const current = await inspectWorkspaceCapacitySoftLimit(designerPage)

  const targetLimit = previous.softLimit ?? 2
  const alreadyMatchesPrevious = previous.enabled
    ? current.enabled && current.softLimit === targetLimit
    : !current.enabled
  if (alreadyMatchesPrevious) {
    return { status: 'unchanged' }
  }

  if (
    options.expectedAppliedLimit !== undefined &&
    !(current.enabled && current.softLimit === options.expectedAppliedLimit)
  ) {
    return { observed: current, status: 'skipped_external_change' }
  }

  if (!previous.enabled) {
    await toggle.click()
    await expect(limitInput).toBeHidden()
    await designerPage.getByRole('button', { name: 'Simpan pengaturan' }).click()
    await expect(designerPage.getByText('Pengaturan ruang kerja tersimpan')).toBeVisible({
      timeout: 15_000,
    })
    return { status: 'restored' }
  }

  if (!current.enabled) {
    await toggle.click()
    await expect(limitInput).toBeVisible()
  }

  await limitInput.fill(String(targetLimit))
  await designerPage.getByRole('button', { name: 'Simpan pengaturan' }).click()
  await expect(designerPage.getByText('Pengaturan ruang kerja tersimpan')).toBeVisible({
    timeout: 15_000,
  })
  return { status: 'restored' }
}

/**
 * Ensure the Designer's Draft editor contains complete, sendable terms with dates overlapping the
 * seeded active demo Projects (`[today, today + 7]` in `Asia/Jakarta`), saving if any field
 * changed.
 */
export async function ensureSendableOverlappingDraft(designerPage: Page): Promise<void> {
  await expect(designerPage.getByText('Editor Draf Proposal')).toBeVisible()

  const startDate = formatJakartaDateOffset(0)
  const deliveryDate = formatJakartaDateOffset(7)

  const amountInput = designerPage.locator('input[name="draftAmount"]')
  if (!(await amountInput.inputValue()).trim()) {
    await amountInput.fill('1040000')
  }

  const startInput = designerPage.locator('input[name="draftStartDate"]')
  const deliveryInput = designerPage.locator('input[name="draftDeliveryDate"]')
  await startInput.fill(startDate)
  await deliveryInput.fill(deliveryDate)

  const revisionsInput = designerPage.locator('input[name="draftIncludedRevisions"]')
  if (!(await revisionsInput.inputValue()).trim()) {
    await revisionsInput.fill('2')
  }

  const usageTrigger = designerPage.getByRole('combobox', {
    name: /Hak penggunaan/i,
  })
  const usageText = ((await usageTrigger.textContent()) ?? '').trim()
  if (usageText.includes('Pilih hak penggunaan')) {
    await selectBaseUiOption(designerPage, /Hak penggunaan/i, 'Komersial')
  }

  const scopeInput = designerPage.locator('textarea[name="draftScope"]')
  if (!(await scopeInput.inputValue()).trim()) {
    await scopeInput.fill(
      'Ilustrasi maskot karakter kucing untuk unggahan organik Instagram resmi kedai kopi.',
    )
  }

  const deliverableInput = designerPage.getByRole('textbox', {
    name: 'Hasil akhir 1',
    exact: true,
  })
  if ((await deliverableInput.count()) === 0) {
    await designerPage.getByRole('button', { name: 'Tambah hasil akhir' }).click()
    await expect(deliverableInput).toBeVisible()
    await deliverableInput.fill('1 PNG transparan 1024 x 1024 piksel')
  }

  const milestoneInput = designerPage.getByRole('textbox', {
    name: 'Milestone 1',
    exact: true,
  })
  if ((await milestoneInput.count()) === 0) {
    await designerPage.getByRole('button', { name: 'Tambah milestone' }).click()
    await expect(milestoneInput).toBeVisible()
    await milestoneInput.fill('Konsep & Penyerahan')
  }

  const termsInput = designerPage.locator('textarea[name="draftTerms"]')
  if (!(await termsInput.inputValue()).trim()) {
    await termsInput.fill(
      'Hak pakai komersial terbatas pada unggahan organik Instagram resmi kedai kopi.',
    )
  }

  const saveButton = designerPage.getByRole('button', { name: 'Simpan Draf' })
  if (await saveButton.isEnabled()) {
    await saveButton.click()
    await expect(designerPage.getByText(/Tersimpan · Revisi #/)).toBeVisible({ timeout: 15_000 })
    await expect(designerPage.getByText('Belum disimpan')).toHaveCount(0)
  }
}
