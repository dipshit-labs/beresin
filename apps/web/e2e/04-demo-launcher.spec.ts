import { expect, test } from '@playwright/test'

import {
  DEMO_DESIGNER_SLUG,
  DEMO_SEED_FIXTURES,
  DEMO_SERVICES,
  loadE2EConfig,
} from './helpers/config'
import { enterDesignerDemoSession, openIsolatedContext } from './helpers/session'

const config = loadE2EConfig()

test.describe('Flow 4 — Dedicated Demo Launcher Tanpa Signup', () => {
  test('Enter Designer demo opens seeded Inbox Requests, Services catalog, and 4-column Project Tracker without signup', async ({
    browser,
  }) => {
    const designer = await openIsolatedContext(browser, config.baseUrl)
    try {
      const { page } = designer

      // 1. Open /demo unauthenticated and enter Designer demo directly (no signup/login form).
      await enterDesignerDemoSession(page)

      // 2. Verify contrasting seeded demo Requests in /workspace/inbox.
      const clearRow = page.getByRole('link', {
        name: `Tinjau komisi ${DEMO_SEED_FIXTURES.clearRequestClient} — ${DEMO_SERVICES.avatar.title}`,
      })
      const ambiguousRow = page.getByRole('link', {
        name: `Tinjau komisi ${DEMO_SEED_FIXTURES.ambiguousRequestClient} — ${DEMO_SERVICES.mascot.title}`,
      })
      await expect(clearRow).toBeVisible({ timeout: 15_000 })
      await expect(ambiguousRow).toBeVisible({ timeout: 15_000 })
      await expect(page.getByText('Analisis selesai').first()).toBeVisible()
      await expect(page.getByText('Menunggu klarifikasi').first()).toBeVisible()

      // 3. Navigate to /workspace/services and verify all 3 seeded Services render.
      await page.getByRole('link', { name: 'Layanan', exact: true }).click()
      await expect(page).toHaveURL(/\/workspace\/services(?:\?|$)/)
      await expect(page.getByRole('heading', { name: 'Katalog Layanan' })).toBeVisible()

      await expect(
        page.getByRole('heading', { name: DEMO_SERVICES.avatar.title, exact: true }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(
        page.getByRole('heading', { name: DEMO_SERVICES.mascot.title, exact: true }),
      ).toBeVisible()
      await expect(
        page.getByRole('heading', { name: DEMO_SERVICES.poster.title, exact: true }),
      ).toBeVisible()

      // 4. Navigate to /workspace/projects and verify 4 fixed columns plus seeded active Projects.
      await page.getByRole('link', { name: 'Pelacak Proyek', exact: true }).click()
      await expect(page).toHaveURL(/\/workspace\/projects(?:\?|$)/)
      await expect(page.getByRole('heading', { name: 'Pelacak Proyek' })).toBeVisible()

      const toDoColumn = page.getByRole('region', { name: 'Kolom To Do' })
      const inProgressColumn = page.getByRole('region', { name: 'Kolom In Progress' })
      const inReviewColumn = page.getByRole('region', { name: 'Kolom In Review' })
      const completedColumn = page.getByRole('region', { name: 'Kolom Completed' })

      await expect(toDoColumn).toBeVisible()
      await expect(inProgressColumn).toBeVisible()
      await expect(inReviewColumn).toBeVisible()
      await expect(completedColumn).toBeVisible()

      await expect(
        toDoColumn.getByRole('heading', {
          name: DEMO_SEED_FIXTURES.toDoProjectClient,
          exact: true,
        }),
      ).toBeVisible({ timeout: 15_000 })
      await expect(
        inProgressColumn.getByRole('heading', {
          name: DEMO_SEED_FIXTURES.inProgressProjectClient,
          exact: true,
        }),
      ).toBeVisible({ timeout: 15_000 })
    } finally {
      await designer.context.close()
    }
  })

  test('Try as Client opens the seeded public demo Service page directly without signup', async ({
    browser,
  }) => {
    const client = await openIsolatedContext(browser, config.baseUrl)
    try {
      const { page } = client

      await page.goto('/demo')
      await expect(page.getByRole('heading', { name: 'Peluncur Demo Beresin' })).toBeVisible()
      await expect(page.getByText('Lingkungan demo interaktif tanpa pendaftaran')).toBeVisible()

      const tryClientLink = page.getByRole('link', { name: /Coba sebagai Klien/i })
      await expect(tryClientLink).toBeVisible()
      await tryClientLink.click()

      await expect(page).toHaveURL(
        new RegExp(`/designers/${DEMO_DESIGNER_SLUG}/services/${DEMO_SERVICES.avatar.slug}$`),
      )
      await expect(page.getByRole('heading', { name: DEMO_SERVICES.avatar.title })).toBeVisible()
      await expect(page.getByRole('link', { name: /Ajukan brief/i })).toBeVisible()
    } finally {
      await client.context.close()
    }
  })
})
