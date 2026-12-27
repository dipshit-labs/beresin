import type { AnalysisResult } from '../../src/contracts/messages.ts'

import { describe, expect, it, vi } from 'vitest'

import { DataUnavailableError } from '../../src/errors/stage-errors.ts'
import { createStubCommissionModelAdapter } from '../../src/mastra/agents/model-adapter/stub-adapter.ts'
import { claimNextCommand } from '../../src/queue/command-queue.ts'
import { enqueueAnalyzeCommand, enqueueResumeCommand, WORKSPACE_A } from '../fixtures.ts'
import { resolveTestAdminDatabaseUrl } from '../pg-harness.ts'
import { setupWorkerHarness } from './worker-test-harness.ts'

describe.skipIf(!resolveTestAdminDatabaseUrl())(
  'CommissionWorker clarification suspend and resume with PostgreSQL',
  () => {
    const harness = setupWorkerHarness()
    const {
      ambiguous,
      clear,
      clearId,
      createWorker,
      readCheckpoint,
      readCommandById,
      readEvents,
      replayWithoutPayload,
      resumeCmd1,
      resumeCmd2,
      saveAnsweredClarification,
      suspendAmbiguousWithDeadlineGap,
    } = harness

    it('suspends once with CommissionClarificationNeeded, resumes to Draft with unanswered unknowns, and preserves replay disposition', async () => {
      const { clarificationId, questions, usageQuestionId, worker } =
        await suspendAmbiguousWithDeadlineGap()

      expect(await readCommandById(ambiguous.commandId)).toMatchObject({ status: 'Completed' })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({
        state: { clarificationId },
        status: 'WaitingClarification',
      })
      const processed = await harness.env.adminPool.query<{ disposition: string | null }>(
        'SELECT disposition FROM agent_workflow.processed_commands WHERE command_id = $1',
        [ambiguous.commandId],
      )
      expect(processed.rows).toEqual([{ disposition: 'ClarificationNeeded' }])

      // Save a partial answer (usage rights answered, deadline unanswered) and resume.
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 1,
      })
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })

      expect(await worker.processNextCommand()).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId: resumeCmd1,
        status: 'Completed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })

      const events = await readEvents()
      expect(events.filter(e => e.type === 'CommissionClarificationNeeded')).toHaveLength(1)
      const completed = events.filter(e => e.type === 'CommissionAnalysisCompleted')
      expect(completed).toHaveLength(1)
      expect(completed[0]!.commandType).toBe('ResumeCommissionAnalysis')
      expect(completed[0]!.clarificationId).toBe(clarificationId)
      expect(completed[0]!.replyRevision).toBe(1)
      expect(completed[0]!.quote.usageRightsAmount).toBe(240000)
      expect(completed[0]!.unknowns).toEqual([
        expect.objectContaining({
          description: expect.stringContaining('Bulan dan tahun berapa tenggat waktu'),
          topic: 'Deadline',
        }),
      ])

      // Replaying AnalyzeCommission after Resume completes still reports ClarificationNeeded.
      const beforeReplay = events.map(e => e.eventId).sort()
      await harness.env.adminPool.query(
        `UPDATE agent_commands SET status = 'Pending', attempts = 0, payload = 'null'::jsonb WHERE id = $1`,
        [ambiguous.commandId],
      )
      expect(await worker.processNextCommand()).toEqual({
        alreadyProcessed: true,
        claimed: true,
        commandId: ambiguous.commandId,
        status: 'ClarificationNeeded',
      })

      // Even after the checkpoint later flips to Failed, AnalyzeCommission replay keeps its disposition.
      await harness.env.adminPool.query(
        `UPDATE agent_workflow.workflow_checkpoints SET status = 'Failed' WHERE run_id = $1`,
        [ambiguous.runId],
      )
      await harness.env.adminPool.query(
        `UPDATE agent_commands SET status = 'Claimed', max_attempts = 1, lease_expires_at = clock_timestamp() WHERE id = $1`,
        [ambiguous.commandId],
      )
      expect(await worker.processNextCommand()).toEqual({
        alreadyProcessed: true,
        claimed: true,
        commandId: ambiguous.commandId,
        status: 'ClarificationNeeded',
      })
      expect((await readEvents()).map(e => e.eventId).sort()).toEqual(beforeReplay)

      // Duplicate new-command ResumeCommissionAnalysis after completion must not emit a second Draft.
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd2,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })
      await harness.env.adminPool.query(
        `UPDATE agent_workflow.workflow_checkpoints SET status = 'Completed' WHERE run_id = $1`,
        [ambiguous.runId],
      )
      expect(await worker.processNextCommand()).toMatchObject({
        alreadyProcessed: true,
        commandId: resumeCmd2,
        status: 'Completed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
      const postDuplicateEvents = await readEvents()
      expect(
        postDuplicateEvents.filter(e => e.type === 'CommissionAnalysisCompleted'),
      ).toHaveLength(1)
      expect(
        postDuplicateEvents.filter(
          e => e.type === 'CommissionAnalysisFailed' && e.commandId === resumeCmd2,
        ),
      ).toHaveLength(0)
    })

    it('falls back to workflow_checkpoints.status for legacy processed_commands rows with NULL disposition', async () => {
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)
      const worker = createWorker()
      expect((await worker.processNextCommand()).status).toBe('Completed')
      await harness.env.adminPool.query(
        'UPDATE agent_workflow.processed_commands SET disposition = NULL WHERE command_id = $1',
        clearId,
      )
      await replayWithoutPayload()
      expect(await worker.processNextCommand()).toMatchObject({
        alreadyProcessed: true,
        status: 'Completed',
      })
    })

    it('rejects stale ResumeCommissionAnalysis after Designer bypass without clobbering the checkpoint', async () => {
      const { clarificationId, questions } = await suspendAmbiguousWithDeadlineGap()
      const checkpointBefore = await readCheckpoint(ambiguous.runId)
      await harness.env.adminPool.query(
        `INSERT INTO clarifications (id, commission_id, run_id, status, questions, answers, reply_revision, bypassed_at)
       VALUES ($1, $2, $3, 'Bypassed', $4::jsonb, NULL, 1, clock_timestamp())`,
        [clarificationId, ambiguous.commissionId, ambiguous.runId, JSON.stringify(questions)],
      )
      await harness.env.adminPool.query('UPDATE agent_runs SET invalidated = TRUE WHERE id = $1', [
        ambiguous.runId,
      ])
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })
      const analyze = vi.fn(createStubCommissionModelAdapter().analyze)
      const worker = createWorker({ modelAdapter: { analyze } })

      expect(await worker.processNextCommand()).toMatchObject({
        commandId: resumeCmd1,
        status: 'Failed',
      })
      expect(analyze).not.toHaveBeenCalled()
      expect(await readCommandById(resumeCmd1)).toMatchObject({
        last_error: 'Input: InputUnavailable',
        status: 'DeadLettered',
      })
      expect(await readCheckpoint(ambiguous.runId)).toEqual(checkpointBefore)
      expect(
        (await readEvents()).filter(e => e.type === 'CommissionAnalysisCompleted'),
      ).toHaveLength(0)

      // Replaying AnalyzeCommission still returns ClarificationNeeded.
      await harness.env.adminPool.query(
        `UPDATE agent_commands SET status = 'Pending', attempts = 0, payload = 'null'::jsonb WHERE id = $1`,
        [ambiguous.commandId],
      )
      expect(await worker.processNextCommand()).toMatchObject({
        alreadyProcessed: true,
        status: 'ClarificationNeeded',
      })
    })

    it('preserves WaitingClarification when a superseded replyRevision fails so the latest revision resumes cleanly', async () => {
      const { clarificationId, questions, usageQuestionId, worker } =
        await suspendAmbiguousWithDeadlineGap()
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 2,
      })
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })
      expect(await worker.processNextCommand()).toMatchObject({
        commandId: resumeCmd1,
        status: 'Failed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({
        status: 'WaitingClarification',
      })

      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd2,
        commissionId: ambiguous.commissionId,
        replyRevision: 2,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })
      expect(await worker.processNextCommand()).toMatchObject({
        commandId: resumeCmd2,
        status: 'Completed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
    })

    it('dead-letters guardrail-violating Clarification questions without emitting CommissionClarificationNeeded', async () => {
      await enqueueAnalyzeCommand(harness.env.adminPool, ambiguous)
      const worker = createWorker({
        modelAdapter: createStubCommissionModelAdapter({
          overridesByCommissionId: {
            [WORKSPACE_A.ambiguousCommissionId]: {
              clarificationQuestions: [
                {
                  topic: 'Budget',
                  question:
                    'Kami tawarkan diskon 15% dengan harga final Rp 600.000 jika setuju hari ini?',
                },
              ],
            },
          },
        }),
      })
      expect(await worker.processNextCommand()).toMatchObject({ status: 'Failed' })
      const events = await readEvents()
      expect(events.some(e => e.type === 'CommissionClarificationNeeded')).toBe(false)
      expect(events.find(e => e.type === 'CommissionAnalysisFailed')).toMatchObject({
        failure: { attempts: 1, code: 'InvalidRecommendation', stage: 'Recommendation' },
      })
    })

    it('recovers an expired ResumeCommissionAnalysis claim with valid clarificationId and replyRevision', async () => {
      const { clarificationId, questions, usageQuestionId, worker } =
        await suspendAmbiguousWithDeadlineGap()
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 1,
      })
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })
      await harness.env.adminPool.query(
        'UPDATE agent_commands SET max_attempts = 1 WHERE id = $1',
        [resumeCmd1],
      )
      expect(
        await claimNextCommand(harness.env.agentPool, {
          leaseDurationMs: 60_000,
          workerId: 'expired',
        }),
      ).toMatchObject({ id: resumeCmd1 })
      await harness.env.adminPool.query(
        'UPDATE agent_commands SET lease_expires_at = clock_timestamp() WHERE id = $1',
        [resumeCmd1],
      )

      expect(await worker.processNextCommand()).toMatchObject({
        commandId: resumeCmd1,
        status: 'Failed',
      })
      const failed = (await readEvents()).find(
        event => event.type === 'CommissionAnalysisFailed' && event.commandId === resumeCmd1,
      )
      expect(failed).toMatchObject({
        clarificationId,
        commandType: 'ResumeCommissionAnalysis',
        failure: { attempts: 1, code: 'WorkflowFailed', stage: 'Workflow' },
        replyRevision: 1,
      })
    })

    it('retires duplicate in-flight ResumeCommissionAnalysis without failing the running analysis', async () => {
      const { clarificationId, questions, usageQuestionId, worker } =
        await suspendAmbiguousWithDeadlineGap()
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 1,
      })
      await harness.env.adminPool.query(
        `UPDATE agent_workflow.workflow_checkpoints
       SET status = 'Running', state = state || jsonb_build_object('startedCommandId', $2::text)
       WHERE run_id = $1`,
        [ambiguous.runId, resumeCmd1],
      )
      const checkpointBefore = await readCheckpoint(ambiguous.runId)
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd2,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })

      expect(await worker.processNextCommand()).toEqual({
        alreadyProcessed: true,
        claimed: true,
        commandId: resumeCmd2,
        status: 'Completed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toEqual(checkpointBefore)
      expect(
        (await readEvents()).filter(
          e => e.type === 'CommissionAnalysisFailed' && e.commandId === resumeCmd2,
        ),
      ).toHaveLength(0)
    })

    it('preserves WaitingClarification and uses agent_runs brief_version when recovering an expired stale Resume', async () => {
      const { clarificationId, questions, usageQuestionId, worker } =
        await suspendAmbiguousWithDeadlineGap()
      const checkpointBefore = await readCheckpoint(ambiguous.runId)
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 1,
      })
      await harness.env.adminPool.query('UPDATE agent_runs SET brief_version = 2 WHERE id = $1', [
        ambiguous.runId,
      ])
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })
      await harness.env.adminPool.query(
        'UPDATE agent_commands SET max_attempts = 1 WHERE id = $1',
        [resumeCmd1],
      )
      await claimNextCommand(harness.env.agentPool, {
        leaseDurationMs: 60_000,
        workerId: 'expired-stale',
      })
      await harness.env.adminPool.query(
        'UPDATE agent_commands SET lease_expires_at = clock_timestamp() WHERE id = $1',
        [resumeCmd1],
      )

      expect(await worker.processNextCommand()).toMatchObject({
        commandId: resumeCmd1,
        status: 'Failed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toEqual(checkpointBefore)
      const failed = (await readEvents()).find(
        event => event.type === 'CommissionAnalysisFailed' && event.commandId === resumeCmd1,
      )
      expect(failed).toMatchObject({ briefVersion: 2 })
    })

    it('dead-letters an expired malformed Resume without blocking subsequent queue claims', async () => {
      const { worker } = await suspendAmbiguousWithDeadlineGap()
      await harness.env.adminPool.query(
        `INSERT INTO agent_commands (id, command_type, schema_version, run_id, commission_id, workspace_id, payload, status, attempts, max_attempts, lease_expires_at)
       VALUES ($1, 'ResumeCommissionAnalysis', 1, $2, $3, $4, '{"type":"ResumeCommissionAnalysis","clarificationId":"bad-id"}'::jsonb, 'Claimed', 1, 1, clock_timestamp())`,
        [resumeCmd1, ambiguous.runId, ambiguous.commissionId, ambiguous.workspaceId],
      )
      await enqueueAnalyzeCommand(harness.env.adminPool, clear)

      expect(await worker.processNextCommand()).toMatchObject({
        commandId: resumeCmd1,
        status: 'Failed',
      })
      expect(await readCommandById(resumeCmd1)).toMatchObject({
        last_error: 'Input: InputUnavailable',
        status: 'DeadLettered',
      })
      expect(await worker.processNextCommand()).toMatchObject({
        commandId: clear.commandId,
        status: 'Completed',
      })
    })

    it('resumes a waiting run from clarifications.questions when no workflow_checkpoints row exists', async () => {
      const { clarificationId, questions, usageQuestionId, worker } =
        await suspendAmbiguousWithDeadlineGap()
      await harness.env.adminPool.query(
        'DELETE FROM agent_workflow.workflow_checkpoints WHERE run_id = $1',
        [ambiguous.runId],
      )
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 1,
      })
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })

      expect(await worker.processNextCommand()).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId: resumeCmd1,
        status: 'Completed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
    })

    it('persists fallback clarifications.questions in the Running checkpoint across retries', async () => {
      const { clarificationId, questions, usageQuestionId } =
        await suspendAmbiguousWithDeadlineGap()
      await harness.env.adminPool.query(
        'DELETE FROM agent_workflow.workflow_checkpoints WHERE run_id = $1',
        [ambiguous.runId],
      )
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 1,
      })
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })

      const stub = createStubCommissionModelAdapter()
      let calls = 0
      const retryingWorker = createWorker({
        retryBaseDelayMs: 10,
        modelAdapter: {
          async analyze(ctx) {
            calls += 1
            if (calls === 1) {
              throw new DataUnavailableError('transient provider error', { retryable: true })
            }
            return stub.analyze(ctx)
          },
        },
      })

      expect(await retryingWorker.processNextCommand()).toMatchObject({
        claimed: true,
        commandId: resumeCmd1,
        status: 'Retried',
      })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({
        state: expect.objectContaining({ questions }),
        status: 'Running',
      })

      await harness.env.adminPool.query(
        'UPDATE agent_commands SET available_at = clock_timestamp() WHERE id = $1',
        [resumeCmd1],
      )
      expect(await retryingWorker.processNextCommand()).toEqual({
        alreadyProcessed: false,
        claimed: true,
        commandId: resumeCmd1,
        status: 'Completed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
    })

    it('classifies matching terminal Resume duplicates on Completed runs without emitting failure events', async () => {
      const { clarificationId, questions, usageQuestionId, worker } =
        await suspendAmbiguousWithDeadlineGap()
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 1,
      })
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })
      expect(await worker.processNextCommand()).toMatchObject({
        commandId: resumeCmd1,
        status: 'Completed',
      })

      await harness.env.adminPool.query(
        "UPDATE agent_runs SET status = 'Completed' WHERE id = $1",
        [ambiguous.runId],
      )
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd2,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })

      expect(await worker.processNextCommand()).toEqual({
        alreadyProcessed: true,
        claimed: true,
        commandId: resumeCmd2,
        status: 'Completed',
      })
      expect(await readCheckpoint(ambiguous.runId)).toMatchObject({ status: 'Completed' })
      expect(
        (await readEvents()).filter(
          event => event.type === 'CommissionAnalysisFailed' && event.commandId === resumeCmd2,
        ),
      ).toHaveLength(0)
    })

    it('emits CommissionAnalysisFailed when a valid Resume fails output contract validation', async () => {
      const { clarificationId, questions, usageQuestionId } =
        await suspendAmbiguousWithDeadlineGap()
      await saveAnsweredClarification({
        answers: [{ answer: 'Komersial untuk media sosial.', questionId: usageQuestionId }],
        clarificationId,
        questions,
        replyRevision: 1,
      })
      await enqueueResumeCommand(harness.env.adminPool, {
        clarificationId,
        commandId: resumeCmd1,
        commissionId: ambiguous.commissionId,
        replyRevision: 1,
        runId: ambiguous.runId,
        workspaceId: ambiguous.workspaceId,
      })

      const badOutputWorker = createWorker({
        modelAdapter: {
          async analyze() {
            return { kind: 'Completed', result: {} as AnalysisResult }
          },
        },
      })
      expect(await badOutputWorker.processNextCommand()).toEqual({
        claimed: true,
        commandId: resumeCmd1,
        status: 'Failed',
      })
      expect(
        (await readEvents()).find(
          event => event.type === 'CommissionAnalysisFailed' && event.commandId === resumeCmd1,
        ),
      ).toMatchObject({
        commandId: resumeCmd1,
        failure: { attempts: 1, code: 'InvalidRecommendation', stage: 'Recommendation' },
      })
    })
  },
)
