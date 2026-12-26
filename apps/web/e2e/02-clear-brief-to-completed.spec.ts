import type { Response } from '@playwright/test'

import { expect, test } from '@playwright/test'

import { DEMO_SERVICES, formatJakartaDateOffset, loadE2EConfig } from './helpers/config'
import { createSyntheticPngAttachment, createUniqueRunTag } from './helpers/fixtures'
import {
  enterDesignerDemoSession,
  openIsolatedContext,
  submitPublicBriefAndExtractMagicLink,
  verifyAndOpenGuestPortal,
  waitForLiveAgentSettledStatus,
} from './helpers/session'

const config = loadE2EConfig()

test.describe('Flow 2 — Clear Brief -> Polling Draft -> Approve & Send -> Accept -> Final Delivery -> Completed', () => {
  test('completes full clear Commission lifecycle across isolated Designer and Guest Client sessions', async ({
    browser,
  }) => {
    const tag = createUniqueRunTag()
    const clientName = `E2E Clear ${tag}`
    const clientEmail = `e2e-clear-${tag}@example.test`
    const finalFileName = `hasil-akhir-${tag}.png`

    const guest = await openIsolatedContext(browser, config.baseUrl)
    const designer = await openIsolatedContext(browser, config.baseUrl)

    try {
      const guestPage = guest.page
      const designerPage = designer.page

      // 1. Designer enters demo workspace first so they can open the new Commission detail page
      // immediately after Brief submission while live Commission Agent analysis is active.
      await enterDesignerDemoSession(designerPage)

      // 2. Guest Client submits an unambiguous personal avatar Brief and verifies portal access.
      const magicLink = await submitPublicBriefAndExtractMagicLink(guestPage, config.baseUrl, {
        budgetAmount: '450000',
        clientEmail,
        clientName,
        description: `Permintaan jelas: satu ilustrasi avatar setengah badan satu karakter bergaya editorial datar dengan latar warna polos. Penggunaan murni pribadi (non-komersial) untuk foto profil. Hasil akhir satu berkas PNG 1024x1024 piksel tanpa kebutuhan cetak atau tergesa-gesa (${tag}).`,
        preferredDeadline: formatJakartaDateOffset(24),
        serviceSlug: DEMO_SERVICES.avatar.slug,
        singleChoiceAnswer: {
          option: 'Pribadi',
          questionPrompt: /Apakah ilustrasi ini untuk penggunaan pribadi atau komersial/i,
        },
      })
      await verifyAndOpenGuestPortal(guestPage, magicLink)

      // 3. Designer refreshes Inbox, opens the new Commission, and observes 2-second live polling
      // without reloading the detail page.
      await designerPage.reload()
      const reviewLink = designerPage.getByRole('link', {
        name: `Tinjau komisi ${clientName} — ${DEMO_SERVICES.avatar.title}`,
      })
      await expect(reviewLink).toBeVisible({ timeout: 15_000 })

      const observedAnalysisStatuses: string[] = []
      const analysisResponseTasks: Promise<void>[] = []
      const onAnalysisResponse = (response: Response) => {
        if (
          response.request().method() === 'GET' &&
          response.ok() &&
          response.url().includes(`/api/v1/designer/commissions/${magicLink.commissionId}/analysis`)
        ) {
          analysisResponseTasks.push(
            response
              .json()
              .then((payload: unknown) => {
                if (
                  typeof payload === 'object' &&
                  payload !== null &&
                  'status' in payload &&
                  typeof payload.status === 'string'
                ) {
                  observedAnalysisStatuses.push(payload.status)
                }
              })
              .catch(() => {
                // Ignore aborted or non-JSON responses during navigation/teardown.
              }),
          )
        }
      }

      designerPage.on('response', onAnalysisResponse)
      let settledStatus: Awaited<ReturnType<typeof waitForLiveAgentSettledStatus>>
      try {
        await reviewLink.click()
        await expect(designerPage).toHaveURL(
          new RegExp(`/workspace/inbox/${magicLink.commissionId}$`),
        )
        settledStatus = await waitForLiveAgentSettledStatus(designerPage, config.agentTimeoutMs)
      } finally {
        designerPage.off('response', onAnalysisResponse)
      }
      await Promise.all(analysisResponseTasks)

      expect(
        settledStatus,
        `Expected clear Brief to complete Commission Agent analysis without failing or pausing (got ${settledStatus}).`,
      ).toBe('Completed')

      if (observedAnalysisStatuses[0] === 'Queued' || observedAnalysisStatuses[0] === 'Running') {
        expect(
          observedAnalysisStatuses.length,
          `Expected 2-second polling to fetch subsequent /analysis updates after initial ${observedAnalysisStatuses[0]} state without reload.`,
        ).toBeGreaterThan(1)
        expect(observedAnalysisStatuses.at(-1)).toBe('Completed')
      }
      test.info().annotations.push({
        type: 'agent-polling-trace',
        description:
          observedAnalysisStatuses.length > 0
            ? `Observed /analysis statuses without reload: ${observedAnalysisStatuses.join(' -> ')}`
            : 'No /analysis response intercepted before completion.',
      })

      // Verify sanitized tool-call log and generated Draft editor appear.
      const toolCallList = designerPage.getByRole('list', {
        name: 'Log panggilan tool Commission Agent',
      })
      await expect(toolCallList).toBeVisible()
      await expect(toolCallList.getByRole('listitem').first()).toBeVisible()
      await expect(designerPage.getByText('Editor Draf Proposal')).toBeVisible()
      await expect(designerPage.getByText(/Tersimpan · Revisi #/)).toBeVisible()

      // 4. Designer makes a light edit to Draft terms, saves, and approves/sends Proposal.
      const termsField = designerPage.locator('textarea[name="draftTerms"]')
      const existingTerms = await termsField.inputValue()
      const editedTerms =
        `${existingTerms.trim()}\nCatatan E2E (${tag}): mencakup pratinjau sketsa awal.`.trim()
      await termsField.fill(editedTerms)

      const saveDraftButton = designerPage.getByRole('button', { name: 'Simpan Draf' })
      await expect(saveDraftButton).toBeEnabled()
      await saveDraftButton.click()
      await expect(designerPage.getByText(/Tersimpan · Revisi #/)).toBeVisible({ timeout: 15_000 })
      await expect(designerPage.getByText('Belum disimpan')).toHaveCount(0)

      await designerPage.getByRole('button', { name: /Setujui & kirim Proposal/i }).click()
      const approveDialog = designerPage.getByRole('dialog', {
        name: /Setujui & kirim Proposal/i,
      })
      await expect(approveDialog).toBeVisible()
      await approveDialog.getByRole('button', { name: /Konfirmasi & kirim Proposal/i }).click()

      await expect(approveDialog).toBeHidden({ timeout: 15_000 })
      await expect(designerPage.getByText('1 versi terkirim')).toBeVisible({ timeout: 15_000 })
      await expect(
        designerPage
          .getByRole('list', { name: 'Riwayat versi proposal' })
          .getByText('Proposal v1', { exact: true }),
      ).toBeVisible()

      // 5. Guest Client reloads private Commission portal and accepts the Proposal.
      await guestPage.reload()
      await expect(
        guestPage.getByRole('heading', { name: 'Proposal Versi 1', exact: true }),
      ).toBeVisible({ timeout: 15_000 })
      await guestPage.getByRole('button', { name: 'Terima Proposal', exact: true }).click()

      const acceptDialog = guestPage.getByRole('alertdialog', {
        name: /Terima Proposal Versi 1\?/i,
      })
      await expect(acceptDialog).toBeVisible()
      await acceptDialog.getByRole('button', { name: /Terima & sepakati Proposal/i }).click()

      await expect(acceptDialog).toBeHidden({ timeout: 15_000 })
      await expect(guestPage.getByText('Disepakati').first()).toBeVisible({ timeout: 15_000 })
      await expect(guestPage.getByText('Belum dimulai').first()).toBeVisible()

      // 6. Designer verifies Project appears in "To Do" column, opens it, and uploads Final Delivery.
      await designerPage.goto('/workspace/projects')
      await expect(designerPage.getByRole('heading', { name: 'Pelacak Proyek' })).toBeVisible()

      const toDoColumn = designerPage.getByRole('region', { name: 'Kolom To Do' })
      await expect(toDoColumn).toBeVisible()
      const projectLink = toDoColumn.getByRole('link', {
        name: `Buka detail proyek ${clientName} — ${DEMO_SERVICES.avatar.title}`,
      })
      await expect(projectLink).toBeVisible({ timeout: 15_000 })
      await projectLink.click()
      await expect(designerPage).toHaveURL(/\/workspace\/projects\/[^/?#]+$/)

      const pngAttachment = createSyntheticPngAttachment(finalFileName)
      await designerPage.locator('input#final-delivery-files').setInputFiles({
        name: pngAttachment.name,
        buffer: pngAttachment.buffer,
        mimeType: pngAttachment.mimeType,
      })
      await designerPage
        .locator('textarea#final-delivery-note')
        .fill(`Penyerahan akhir E2E (${tag}) dalam format PNG siap pakai.`)

      await designerPage
        .getByRole('button', { name: 'Kirim penyerahan akhir', exact: true })
        .click()
      const deliveryDialog = designerPage.getByRole('alertdialog', {
        name: /Kirim berkas penyerahan akhir ke klien\?/i,
      })
      await expect(deliveryDialog).toBeVisible()
      await deliveryDialog.getByRole('button', { name: /Ya, kirim penyerahan akhir/i }).click()

      await expect(deliveryDialog).toBeHidden({ timeout: 25_000 })
      await expect(
        designerPage.getByText('Menunggu persetujuan akhir dari klien (Dalam peninjauan)'),
      ).toBeVisible({ timeout: 20_000 })
      await expect(designerPage.getByText('Dalam peninjauan').first()).toBeVisible()

      // 7. Guest Client reloads same private Commission URL and explicitly accepts Final Delivery.
      await guestPage.reload()
      await expect(
        guestPage.getByRole('heading', { name: 'Penyerahan Akhir (Final Delivery)', exact: true }),
      ).toBeVisible({
        timeout: 15_000,
      })
      await expect(guestPage.getByText(finalFileName, { exact: true })).toBeVisible()
      await expect(guestPage.getByText('Menunggu penerimaan akhir Anda')).toBeVisible()

      await guestPage.getByRole('button', { name: 'Terima hasil akhir', exact: true }).click()
      const acceptFinalDialog = guestPage.getByRole('alertdialog', {
        name: /Terima hasil akhir proyek ini\?/i,
      })
      await expect(acceptFinalDialog).toBeVisible()
      await acceptFinalDialog
        .getByRole('button', { name: /Ya, terima hasil akhir & selesaikan/i })
        .click()

      await expect(acceptFinalDialog).toBeHidden({ timeout: 15_000 })
      await expect(guestPage.getByText('Proyek & Komisi Selesai')).toBeVisible({ timeout: 15_000 })
      await expect(guestPage.getByText('Selesai', { exact: true }).first()).toBeVisible()

      // 8. Designer verifies both Project (in Completed column) and Commission are Completed.
      await designerPage.goto('/workspace/projects')
      const completedColumn = designerPage.getByRole('region', { name: 'Kolom Completed' })
      await expect(completedColumn).toBeVisible()
      await expect(
        completedColumn.getByRole('link', {
          name: `Buka detail proyek ${clientName} — ${DEMO_SERVICES.avatar.title}`,
        }),
      ).toBeVisible({ timeout: 15_000 })

      await designerPage.goto(`/workspace/inbox/${magicLink.commissionId}`)
      await expect(designerPage.getByText('Selesai', { exact: true }).first()).toBeVisible({
        timeout: 15_000,
      })
    } finally {
      await guest.context.close()
      await designer.context.close()
    }
  })
})
