import { expect, test } from '@playwright/test'

import {
  DEMO_DESIGNER_SLUG,
  DEMO_SERVICES,
  formatJakartaDateOffset,
  loadE2EConfig,
} from './helpers/config'
import { createUniqueRunTag } from './helpers/fixtures'
import {
  extractMagicLinkFromDemoBanner,
  openIsolatedContext,
  selectBaseUiOption,
  verifyAndOpenGuestPortal,
} from './helpers/session'

const config = loadE2EConfig()

test.describe('Flow 1 — Public Service -> Hybrid Brief -> Magic Link -> Private Guest Portal', () => {
  test('unauthenticated visitor submits hybrid Brief and verifies private Commission portal via demo helper banner', async ({
    browser,
  }) => {
    const tag = createUniqueRunTag()
    const clientName = `E2E Flow1 ${tag}`
    const clientEmail = `e2e-flow1-${tag}@example.test`
    const briefDescription = `Ilustrasi setengah badan satu karakter bergaya editorial dengan latar warna polos dan hasil akhir satu PNG 1024x1024 untuk avatar pribadi (${tag}).`

    const guest = await openIsolatedContext(browser, config.baseUrl)
    try {
      const { page } = guest

      // 1. Open QR target public Service page unauthenticated.
      await page.goto(`/designers/${DEMO_DESIGNER_SLUG}/services/${DEMO_SERVICES.avatar.slug}`)
      await expect(page.getByRole('heading', { name: DEMO_SERVICES.avatar.title })).toBeVisible()
      await expect(page.getByText('5 hari kerja')).toBeVisible()
      await expect(page.getByText('Ringkasan Aturan Layanan')).toBeVisible()

      const applyLink = page.getByRole('link', { name: /Ajukan brief/i })
      await expect(applyLink).toBeVisible()
      await applyLink.click()
      await expect(page).toHaveURL(
        new RegExp(`/designers/${DEMO_DESIGNER_SLUG}/services/${DEMO_SERVICES.avatar.slug}/brief$`),
      )

      // 2. Fill and submit the hybrid Brief form.
      await page.getByLabel(/Nama lengkap/i).fill(clientName)
      await page.getByLabel(/Alamat email/i).fill(clientEmail)
      await page.getByLabel(/Deskripsi proyek/i).fill(briefDescription)
      await page.getByLabel(/Tenggat waktu pilihan/i).fill(formatJakartaDateOffset(24))
      await page.getByLabel(/Anggaran pilihan/i).fill('400000')
      await selectBaseUiOption(
        page,
        /Apakah ilustrasi ini untuk penggunaan pribadi atau komersial/i,
        'Pribadi',
      )

      await page.getByRole('button', { name: 'Kirim brief' }).click()

      // 3. Verify receipt state and demo email helper banner.
      await expect(page.getByRole('heading', { name: 'Brief Anda telah diterima' })).toBeVisible({
        timeout: 20_000,
      })
      await expect(page.getByText('Belum menjadi pemesanan resmi')).toBeVisible()

      const magicLink = await extractMagicLinkFromDemoBanner(page, config.baseUrl)
      expect(magicLink.commissionId).toBeTruthy()
      expect(['fragment', 'query']).toContain(magicLink.tokenTransport)

      // 4. Redeem magic link and verify private Guest Commission portal loads without 401/403.
      await verifyAndOpenGuestPortal(page, magicLink)

      await expect(page.getByText(DEMO_SERVICES.avatar.title).first()).toBeVisible()
      await expect(page.getByText(briefDescription)).toBeVisible()
      await expect(page.getByText(clientName)).toBeVisible()
    } finally {
      await guest.context.close()
    }
  })
})
