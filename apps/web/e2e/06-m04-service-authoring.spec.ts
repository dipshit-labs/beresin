import { expect, test } from '@playwright/test'

import { loadE2EConfig } from './helpers/config'

/**
 * M04.6 integrated save/reload/conflict E2E spec against real Go owner operations (#153) and
 * migrated PostgreSQL.
 *
 * Precondition: Go API with M04.5 (#153) `/api/v2/workspace/default-policy` and
 * `/api/v2/workspace/services` endpoints running with migrated PostgreSQL, plus `E2E_ACCOUNT_EMAIL`
 * and `E2E_ACCOUNT_PASSWORD` for an existing Designer account whose Workspace has at least one
 * persisted v2 Service (seeded via `apps/api/cmd/web-e2e-seed` in CI).
 */
test.describe('M04.6 Designer Service editor and Client preview (Go #153 + PostgreSQL)', () => {
  test('saves versioned service edits, reloads from PostgreSQL, preserves overrides on Workspace default change, and handles stale revision conflict', async ({
    browser,
    context,
    page,
  }) => {
    const config = loadE2EConfig()

    // Probe via Next.js proxy on the same origin so session cookies match browser requests
    const probe = await page.request.get(`${config.baseUrl}/api/v2/workspace/default-policy`)
    test.skip(
      probe.status() === 404 || probe.status() === 503,
      'M04.5 (#153) Go owner operations (/api/v2/workspace/default-policy) are not running.',
    )

    // Sign in via v2 password session through Next.js proxy on baseUrl if unauthenticated
    if (probe.status() === 401) {
      const email = process.env.E2E_ACCOUNT_EMAIL
      const password = process.env.E2E_ACCOUNT_PASSWORD
      test.skip(
        !email || !password,
        'Set E2E_ACCOUNT_EMAIL and E2E_ACCOUNT_PASSWORD to authenticate against live Go #153.',
      )
      const signInRes = await page.request.post(`${config.baseUrl}/api/v2/session/password`, {
        data: { email, password },
      })
      expect(signInRes.ok()).toBe(true)
    }

    // 1. Open Designer Service editor
    await page.goto('/studio/services')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    // 2. Edit Base Price and verify save + reload from PostgreSQL
    const basePriceInput = page.getByRole('textbox', { name: /Harga dasar/i })
    await basePriceInput.fill('650000')
    await page.getByRole('button', { name: /Simpan perubahan|Simpan layanan/i }).click()
    await expect(page.getByRole('status').filter({ hasText: /Tersimpan \(/i })).toBeVisible()

    await page.reload()
    await expect(page.getByRole('textbox', { name: /Harga dasar/i })).toHaveValue('650.000')

    // 3. Edit Workspace default policy and verify inherited revision updates while override stays intact
    await page.getByRole('button', { name: /Ubah bawaan ruang kerja/i }).click()
    const defaultRevisionsInput = page.getByLabel(/Jumlah revisi bawaan/i)
    await defaultRevisionsInput.fill('3')
    await page.getByRole('button', { name: /Simpan bawaan ruang kerja/i }).click()
    await expect(
      page.getByRole('main').getByText(/Aturan bawaan ruang kerja diperbarui/i),
    ).toBeVisible()

    await page.reload()
    await expect(page.getByText(/3 kali revisi/i)).toBeVisible()
    await expect(page.getByLabel(/Hak pakai khusus layanan ini/i)).toHaveValue('Personal use only.')

    // 4. Switch to dedicated Client preview and assert policy values + zero private leaks
    await page.getByRole('tab', { name: /Pratinjau klien/i }).click()
    const previewPanel = page.getByRole('tabpanel')
    await expect(previewPanel.getByText(/Mode pratinjau klien/i)).toBeVisible()
    await expect(previewPanel).toContainText('Personal use only.')
    await expect(previewPanel).toContainText('3')
    for (const forbidden of [
      'quote_only',
      'Paid advertising license',
      'Private adjustments',
      'Offer only when the Client states paid advertising use.',
      'Ask about print size before quoting.',
      'Confirm rush requests.',
      '50000000-0000-4000-8000-000000000002',
      '60000000-0000-4000-8000-000000000003',
    ]) {
      await expect(previewPanel).not.toContainText(forbidden)
    }

    // 5. Simulate concurrent edit from a second authenticated context to trigger 409 conflict
    const storageState = await context.storageState()
    const secondContext = await browser.newContext({ storageState })
    const secondPage = await secondContext.newPage()
    try {
      await secondPage.goto('/studio/services')
      await secondPage.getByLabel(/Nama layanan/i).fill('Poster Konser Revisi Tab 2')
      await secondPage.getByRole('button', { name: /Simpan perubahan/i }).click()
      await expect(
        secondPage.getByRole('status').filter({ hasText: /Tersimpan \(/i }),
      ).toBeVisible()
    } finally {
      await secondContext.close()
    }

    // Return to tab 1 (stale expectedServiceRevision) and attempt save -> must preserve unsaved edit
    await page.getByRole('tab', { name: /Editor layanan/i }).click()
    await page.getByLabel(/Nama layanan/i).fill('Draft Tab 1 Yang Harus Aman')
    await page.getByRole('button', { name: /Simpan perubahan/i }).click()
    await expect(
      page.getByRole('alert').filter({ hasText: /Revisi layanan sudah berubah/i }),
    ).toBeVisible()
    await expect(page.getByLabel(/Nama layanan/i)).toHaveValue('Draft Tab 1 Yang Harus Aman')
  })
})
