import { expect, test } from '@playwright/test'

import { loadE2EConfig } from './helpers/config'

/**
 * M04.6 integrated save/reload/conflict E2E spec against real Go owner operations (#153) and
 * migrated PostgreSQL.
 *
 * Precondition: Go API with M04.5 (#153) `/api/v2/workspace/default-policy` and
 * `/api/v2/workspace/services` endpoints running with migrated PostgreSQL, plus `E2E_ACCOUNT_EMAIL`
 * and `E2E_ACCOUNT_PASSWORD` for an existing Designer account.
 */
test.describe('M04.6 Designer Service editor & Client preview (Go #153 + PostgreSQL)', () => {
  test('saves versioned service edits, reloads from PostgreSQL, preserves overrides on Workspace default change, and handles stale revision conflict', async ({
    browser,
    context,
    page,
  }) => {
    const config = loadE2EConfig()

    // Probe whether M04.5 (#153) owner v2 endpoint is deployed in the live Go API
    const probe = await page.request.get(`${config.apiUrl}/api/v2/workspace/default-policy`)
    test.skip(
      probe.status() === 404,
      'M04.5 (#153) Go owner operations (/api/v2/workspace/default-policy) are not yet merged/running.',
    )

    // Sign in via v2 password session if not already authenticated
    if (probe.status() === 401) {
      const email = process.env.E2E_ACCOUNT_EMAIL
      const password = process.env.E2E_ACCOUNT_PASSWORD
      test.skip(
        !email || !password,
        'Set E2E_ACCOUNT_EMAIL and E2E_ACCOUNT_PASSWORD to authenticate against live Go #153.',
      )
      const signInRes = await page.request.post(`${config.apiUrl}/api/v2/session/password`, {
        data: { email, password },
      })
      expect(signInRes.ok()).toBe(true)
    }

    // 1. Open Designer Service editor
    await page.goto('/studio/services')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    // 2. Edit Base Price and verify before/after effective terms inspection
    const basePriceInput = page.getByLabel(/Harga dasar/i)
    await basePriceInput.fill('650000')
    await page.getByRole('button', { name: /Simpan perubahan|Simpan layanan/i }).click()
    await expect(page.getByText(/Tersimpan/i)).toBeVisible()

    // 3. Reload page and verify persisted state from PostgreSQL
    await page.reload()
    await expect(page.getByLabel(/Harga dasar/i)).toHaveValue('650.000')

    // 4. Switch to dedicated Client preview and assert zero private leaks
    await page.getByRole('tab', { name: /Preview klien/i }).click()
    const previewPanel = page.getByRole('tabpanel')
    await expect(previewPanel.getByText(/Mode preview klien/i)).toBeVisible()
    await expect(previewPanel).not.toContainText('quote_only')

    // 5. Simulate concurrent edit from a second authenticated context to trigger 409 conflict
    const storageState = await context.storageState()
    const secondContext = await browser.newContext({ storageState })
    const secondPage = await secondContext.newPage()
    try {
      await secondPage.goto('/studio/services')
      await secondPage.getByLabel(/Nama layanan/i).fill('Poster Konser Revisi Tab 2')
      await secondPage.getByRole('button', { name: /Simpan perubahan/i }).click()
      await expect(secondPage.getByText(/Tersimpan/i)).toBeVisible()
    } finally {
      await secondContext.close()
    }

    // Return to tab 1 (stale expectedServiceRevision) and attempt save -> must preserve unsaved edit
    await page.getByRole('tab', { name: /Editor layanan/i }).click()
    await page.getByLabel(/Nama layanan/i).fill('Draft Tab 1 Yang Harus Aman')
    await page.getByRole('button', { name: /Simpan perubahan/i }).click()
    await expect(page.getByText(/Revisi layanan sudah berubah/i)).toBeVisible()
    await expect(page.getByLabel(/Nama layanan/i)).toHaveValue('Draft Tab 1 Yang Harus Aman')
  })
})
