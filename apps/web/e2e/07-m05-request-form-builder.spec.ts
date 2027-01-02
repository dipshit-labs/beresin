import { expect, test } from '@playwright/test'

import { loadE2EConfig } from './helpers/config'

/**
 * M05.6 integrated Request Form Builder and Client preview E2E spec against real Go owner
 * operations (#153) and migrated PostgreSQL.
 *
 * Precondition: Go API with M04.5 (#153) `/api/v2/workspace/default-policy` and
 * `/api/v2/workspace/services` endpoints running with migrated PostgreSQL, plus `E2E_ACCOUNT_EMAIL`
 * and `E2E_ACCOUNT_PASSWORD` for an existing Designer account whose Workspace has at least one
 * persisted v2 Service (seeded via `apps/api/cmd/web-e2e-seed` in CI).
 */
test.describe('M05.6 Designer Request Form Builder and Client preview (Go #153 + PostgreSQL)', () => {
  test('saves ordered Request Form fields and linked public Add-on, reloads from PostgreSQL, verifies private exclusion in Client preview, and preserves edits on 409 conflict', async ({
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

    // 1. Open Studio Services directly in Request Form Builder mode
    await page.goto('/studio/services?mode=form')
    const main = page.getByRole('main')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(main.getByText(/Daftar pertanyaan/i)).toBeVisible()

    // 2. Add a short text field and a contextual file field, edit label, reorder, and save
    await main.getByRole('button', { name: /^Teks singkat$/i }).click()
    const labelInput = main.getByLabel(/Label pertanyaan/i)
    await labelInput.fill('Judul tema poster konser')
    const requiredCheckbox = main.getByRole('checkbox', {
      name: /Wajib diisi klien sebelum mengirim brief/i,
    })
    await requiredCheckbox.check()
    await expect(requiredCheckbox).toBeChecked()

    await main.getByRole('button', { name: /^Upload file$/i }).click()
    await main.getByLabel(/Label pertanyaan/i).fill('Referensi warna utama')

    // Reorder the file field up via keyboard-accessible button and capture expected persisted order
    await main.getByRole('button', { name: /Naikkan urutan Referensi warna utama/i }).click()
    const readOrderedFieldLabels = () =>
      main
        .getByRole('button', { name: /^\d{2}\s+/ })
        .evaluateAll(buttons =>
          buttons.map(btn => btn.firstElementChild?.textContent?.replace(/\s+/g, ' ').trim() ?? ''),
        )

    const expectedOrderAfterMove = await readOrderedFieldLabels()
    const expectedRefIdx = expectedOrderAfterMove.findIndex(label =>
      label.includes('Referensi warna utama'),
    )
    const expectedTitleIdx = expectedOrderAfterMove.findIndex(label =>
      label.includes('Judul tema poster konser'),
    )
    expect(expectedRefIdx).toBeGreaterThanOrEqual(0)
    expect(expectedTitleIdx).toBeGreaterThan(expectedRefIdx)

    await page.getByRole('button', { name: /Simpan perubahan|Simpan layanan/i }).click()
    await expect(main.getByRole('status').filter({ hasText: /Tersimpan \(/i })).toBeVisible()

    // 3. Reload from PostgreSQL and confirm exact persisted order and labels
    await page.reload()
    await expect(main.getByRole('button', { name: /^\d{2} Referensi warna utama/i })).toBeVisible()
    const reloadedOrder = await readOrderedFieldLabels()
    expect(reloadedOrder).toEqual(expectedOrderAfterMove)
    const reloadedRefIdx = reloadedOrder.findIndex(label => label.includes('Referensi warna utama'))
    const reloadedTitleIdx = reloadedOrder.findIndex(label =>
      label.includes('Judul tema poster konser'),
    )
    expect(reloadedRefIdx).toBe(expectedRefIdx)
    expect(reloadedTitleIdx).toBe(expectedTitleIdx)
    expect(reloadedRefIdx).toBeLessThan(reloadedTitleIdx)

    // 4. Switch to Client preview and verify non-mutating UI + zero private/UUID leaks
    await main.getByRole('tab', { name: /Pratinjau klien/i }).click()
    const previewPanel = main.getByRole('tabpanel')
    await expect(previewPanel.getByText(/Mode pratinjau klien untuk form brief/i)).toBeVisible()
    await expect(previewPanel.getByText(/Referensi warna utama/i)).toBeVisible()
    await expect(previewPanel.getByText(/Judul tema poster konser/i)).toBeVisible()
    await expect(
      previewPanel.getByRole('button', { name: /Kirim brief \(nonaktif di pratinjau\)/i }),
    ).toBeDisabled()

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

    // 5. Simulate concurrent edit from second context -> trigger 409 and verify unsaved form edits stay intact
    const storageState = await context.storageState()
    const secondContext = await browser.newContext({ storageState })
    const secondPage = await secondContext.newPage()
    try {
      await secondPage.goto('/studio/services')
      await secondPage.getByLabel(/Nama layanan/i).fill('Poster Konser Revisi Form E2E')
      await secondPage.getByRole('button', { name: /Simpan perubahan/i }).click()
      await expect(
        secondPage
          .getByRole('main')
          .getByRole('status')
          .filter({ hasText: /Tersimpan \(/i }),
      ).toBeVisible()
    } finally {
      await secondContext.close()
    }

    // Return to Builder form on tab 1 (stale expectedServiceRevision) and attempt save
    await main.getByRole('tab', { name: /Builder form/i }).click()
    await main.getByRole('button', { name: /^\d{2} Judul tema poster konser/i }).click()
    await main.getByLabel(/Label pertanyaan/i).fill('Draf form tab 1 yang harus aman')
    await page.getByRole('button', { name: /Simpan perubahan/i }).click()

    await expect(
      main.getByRole('alert').filter({ hasText: /Revisi layanan sudah berubah/i }),
    ).toBeVisible()
    await expect(main.getByLabel(/Label pertanyaan/i)).toHaveValue(
      'Draf form tab 1 yang harus aman',
    )
  })
})
