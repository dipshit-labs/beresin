import type { Page } from '@playwright/test'

import type { CapacitySoftLimitSnapshot } from './helpers/session'

import { expect, test } from '@playwright/test'

import { DEMO_SERVICES, formatJakartaDateOffset, loadE2EConfig } from './helpers/config'
import { createUniqueRunTag } from './helpers/fixtures'
import {
  ensureSendableOverlappingDraft,
  enterDesignerDemoSession,
  openIsolatedContext,
  readWorkspaceCapacitySoftLimit,
  restoreWorkspaceCapacitySoftLimit,
  setWorkspaceCapacitySoftLimit,
  submitPublicBriefAndExtractMagicLink,
  verifyAndOpenGuestPortal,
  waitForLiveAgentSettledStatus,
} from './helpers/session'

const config = loadE2EConfig()

async function completeClarificationOrBypass(
  designerPage: Page,
  guestPage: Page,
  commissionId: string,
): Promise<void> {
  const bypassButton = designerPage.getByRole('button', { name: 'Lewati klarifikasi' })
  await expect(bypassButton).toBeVisible()

  if (config.forceBypassClarification) {
    test.info().annotations.push({
      type: 'clarification-path',
      description:
        'Exercised Designer Bypass Clarification path (E2E_FORCE_BYPASS_CLARIFICATION=true).',
    })
    await bypassButton.click()
    const bypassDialog = designerPage.getByRole('alertdialog', {
      name: /Lewati klarifikasi yang tertunda\?/i,
    })
    await expect(bypassDialog).toBeVisible()
    await bypassDialog.getByRole('button', { name: /Ya, lewati klarifikasi/i }).click()
    await expect(bypassDialog).toBeHidden({ timeout: 15_000 })
    await expect(designerPage.getByText(/Dilewati desainer/i)).toBeVisible({
      timeout: 15_000,
    })
    return
  }

  test.info().annotations.push({
    type: 'clarification-path',
    description:
      'Commission Agent paused at WaitingClarification; completed Guest Client clarification reply round.',
  })
  await guestPage.reload()
  await expect(guestPage.getByText('Klarifikasi Menunggu Jawaban Anda')).toBeVisible({
    timeout: 15_000,
  })

  const replyFields = guestPage.locator('textarea[name^="clarification."]')
  const fieldCount = await replyFields.count()
  expect(fieldCount).toBeGreaterThan(0)
  for (let index = 0; index < fieldCount; index += 1) {
    await replyFields
      .nth(index)
      .fill(
        'Penggunaan komersial terbatas untuk unggahan organik Instagram resmi kedai kopi, tanpa iklan berbayar dan tanpa kemasan cetak.',
      )
  }

  await guestPage.getByRole('button', { name: 'Kirim jawaban klarifikasi' }).click()
  await expect(guestPage.getByText('Klarifikasi Telah Dijawab')).toBeVisible({
    timeout: 15_000,
  })

  // Refresh Designer view and await the analysis GET response so CommissionDetailView leaves the
  // stale WaitingClarification state and starts its 2-second polling loop, then wait for a
  // terminal resumed state (Completed or Failed).
  const refreshAnalysisResponse = designerPage.waitForResponse(
    response =>
      response.url().includes(`/api/v1/designer/commissions/${commissionId}/analysis`) &&
      response.request().method() === 'GET' &&
      response.ok(),
  )
  await designerPage.getByRole('button', { name: 'Segarkan' }).click()
  await refreshAnalysisResponse
  const resumedStatus = await waitForLiveAgentSettledStatus(designerPage, config.agentTimeoutMs, {
    allowedStatuses: ['Completed', 'Failed'],
  })
  test.info().annotations.push({
    type: 'agent-resume-status',
    description: `Resumed Commission Agent run settled with status: ${resumedStatus}`,
  })
  expect(
    resumedStatus,
    `Expected resumed Commission Agent run after Clarification reply to complete (got ${resumedStatus}).`,
  ).toBe('Completed')
}

async function restoreCapacityLimitForCleanup(
  designerPage: Page,
  previousCapacityLimit: CapacitySoftLimitSnapshot,
): Promise<Error | null> {
  try {
    const restoreResult = await restoreWorkspaceCapacitySoftLimit(
      designerPage,
      previousCapacityLimit,
      { expectedAppliedLimit: 1 },
    )
    if (restoreResult.status === 'skipped_external_change') {
      const observedState = restoreResult.observed.enabled
        ? `enabled (${String(restoreResult.observed.softLimit ?? 'unknown')})`
        : 'disabled'
      test.info().annotations.push({
        type: 'cleanup-warning',
        description: `Skipped restoring Workspace capacitySoftLimit because its current value (${observedState}) no longer matches the test value (1).`,
      })
    }
    return null
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    const expectedState = previousCapacityLimit.enabled
      ? `enabled (${String(previousCapacityLimit.softLimit ?? 2)})`
      : 'disabled'
    const diagnostic = `Failed to restore Workspace capacitySoftLimit to ${expectedState}; the shared demo Workspace may still be left at 1 and require manual recovery or POST /api/v1/demo/reset. Underlying error: ${detail}`
    test.info().annotations.push({
      type: 'cleanup-error',
      description: diagnostic,
    })
    console.error(diagnostic)
    return new Error(diagnostic, { cause: error })
  }
}

test.describe('Flow 3 — Ambiguous Brief + Overlapping Deadline -> Clarification/Bypass -> Capacity Soft-Limit -> Request Changes Releases Hold', () => {
  test('enforces Clarification or Designer bypass, Capacity soft-limit checkbox, and Hold release on Client request changes', async ({
    browser,
  }) => {
    const tag = createUniqueRunTag()
    const clientName = `E2E Maskot ${tag}`
    const clientEmail = `e2e-maskot-${tag}@example.test`
    const changeRequestNote = `Mohon sesuaikan jadwal pengiriman agar lebih longgar dan tidak bertumpuk (${tag}).`

    const designer = await openIsolatedContext(browser, config.baseUrl)
    const guest = await openIsolatedContext(browser, config.baseUrl)

    let previousCapacityLimit: CapacitySoftLimitSnapshot | null = null
    let restoreError: Error | null = null

    try {
      const designerPage = designer.page
      const guestPage = guest.page

      // 1. Designer enters demo Workspace, snapshots capacitySoftLimit before mutating it, and
      // lowers it to 1 so the 2 seeded active Projects ([today-2..today+9] and [today..today+12])
      // strictly exceed the soft limit (2 > 1).
      await enterDesignerDemoSession(designerPage)
      previousCapacityLimit = await readWorkspaceCapacitySoftLimit(designerPage)
      await setWorkspaceCapacitySoftLimit(designerPage, 1)

      // 2. Guest Client submits an intentionally ambiguous Mascot Brief with an overlapping deadline.
      const magicLink = await submitPublicBriefAndExtractMagicLink(guestPage, config.baseUrl, {
        budgetAmount: '1000000',
        clientEmail,
        clientName,
        description: `Butuh satu ilustrasi maskot karakter kucing untuk pembukaan kedai kopi minggu depan. Hasil akhir satu PNG transparan 1024x1024. Belum pasti apakah juga akan dipakai di iklan berbayar atau kemasan cetak. Tolong pastikan dulu hak penggunaan yang dibutuhkan (${tag}).`,
        preferredDeadline: formatJakartaDateOffset(7),
        serviceSlug: DEMO_SERVICES.mascot.slug,
      })
      await verifyAndOpenGuestPortal(guestPage, magicLink)

      // 3. Designer opens Commission and observes live Commission Agent execution.
      await designerPage.goto(`/workspace/inbox/${magicLink.commissionId}`)
      const initialStatus = await waitForLiveAgentSettledStatus(designerPage, config.agentTimeoutMs)

      expect(
        initialStatus,
        `Expected ambiguous Brief to pause at WaitingClarification before running ${config.forceBypassClarification ? 'Designer bypass' : 'Guest clarification reply'} (got ${initialStatus}).`,
      ).toBe('WaitingClarification')

      await completeClarificationOrBypass(designerPage, guestPage, magicLink.commissionId)

      // 4. Ensure Draft terms are complete and dated inside the overlapping window [today..today+7].
      await ensureSendableOverlappingDraft(designerPage)

      // 5. Open Approve & send dialog and verify Capacity soft-limit checkbox gate.
      await designerPage.getByRole('button', { name: /Setujui & kirim Proposal/i }).click()
      const approveDialog = designerPage.getByRole('dialog', {
        name: /Setujui & kirim Proposal/i,
      })
      await expect(approveDialog).toBeVisible()

      const confirmSendButton = approveDialog.getByRole('button', {
        name: /Konfirmasi & kirim Proposal/i,
      })
      const capacityWarningBanner = approveDialog.getByText(
        /Peringatan (batas kapasitas lunak terlampaui|kapasitas terbaru dari server)/i,
      )

      // If Draft dates were edited manually so advisory snapshot dates differ, the first submit
      // triggers the authoritative Go API 409 `capacity_confirmation_required` response.
      if (!(await capacityWarningBanner.isVisible())) {
        await confirmSendButton.click()
      }

      await expect(capacityWarningBanner).toBeVisible({ timeout: 15_000 })
      await expect(confirmSendButton).toBeDisabled()

      const overCapacityCheckbox = approveDialog.getByRole('checkbox', {
        name: /Saya telah meninjau beban kapasitas terbaru/i,
      })
      await expect(overCapacityCheckbox).toBeVisible()
      await expect(overCapacityCheckbox).not.toBeChecked()

      await overCapacityCheckbox.click()
      await expect(overCapacityCheckbox).toBeChecked()
      await expect(confirmSendButton).toBeEnabled()

      await confirmSendButton.click()
      await expect(approveDialog).toBeHidden({ timeout: 15_000 })

      // Verify Proposal Valid and Hold Active appear in Designer detail view.
      await expect(designerPage.getByText('1 versi terkirim')).toBeVisible({ timeout: 15_000 })
      await expect(designerPage.getByText('Slot ditahan sementara')).toBeVisible({
        timeout: 15_000,
      })

      // 6. Guest Client opens private Commission portal and submits Request Changes with a note.
      await guestPage.reload()
      await expect(
        guestPage.getByRole('heading', { name: 'Proposal Versi 1', exact: true }),
      ).toBeVisible({ timeout: 15_000 })

      await guestPage.getByRole('button', { name: /Tolak \/ Minta perubahan/i }).click()
      const declineDialog = guestPage.getByRole('dialog', {
        name: /Tolak atau minta perubahan/i,
      })
      await expect(declineDialog).toBeVisible()

      const requestChangesRadio = declineDialog.getByRole('radio', { name: /Minta perubahan/i })
      if (!(await requestChangesRadio.isChecked())) {
        await requestChangesRadio.check()
      }
      await declineDialog.locator('textarea[name="proposalDeclineNote"]').fill(changeRequestNote)
      await declineDialog
        .getByRole('button', { name: 'Kirim permintaan perubahan', exact: true })
        .click()

      await expect(declineDialog).toBeHidden({ timeout: 15_000 })
      await expect(
        guestPage.getByText('Permintaan perubahan untuk Proposal v1 telah dicatat'),
      ).toBeVisible({ timeout: 15_000 })

      // 7. Designer refreshes Commission detail and verifies Hold is Released and note is visible.
      await designerPage.getByRole('button', { name: 'Segarkan' }).click()
      await expect(designerPage.getByText('Slot dilepas', { exact: true })).toBeVisible({
        timeout: 15_000,
      })
      await expect(designerPage.getByText(/Klien meminta perubahan \(Proposal v1\)/i)).toBeVisible()
      await expect(designerPage.getByText(changeRequestNote).first()).toBeVisible()
      await expect(designerPage.getByText('Terbuka', { exact: true }).first()).toBeVisible()
    } finally {
      if (previousCapacityLimit !== null) {
        restoreError = await restoreCapacityLimitForCleanup(designer.page, previousCapacityLimit)
      }
      try {
        await guest.context.close()
      } finally {
        await designer.context.close()
      }
    }

    if (restoreError !== null) {
      throw restoreError
    }
  })
})
