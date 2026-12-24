import type { CommissionScope } from '../db/scoped-repository.ts'

import { RequestContext } from '@mastra/core/request-context'
import { z } from 'zod'

/**
 * JSON-serializable per-command execution scope passed through Mastra RequestContext. Keeps
 * Commission identity and reference time out of tool input schemas and out of singleton state.
 */
export const commissionRequestContextSchema = z.object({
  briefVersion: z.number().int().positive(),
  clarificationId: z.uuid().optional(),
  commissionId: z.uuid(),
  referenceTimeIso: z.iso.datetime(),
  replyRevision: z.number().int().positive().optional(),
  runId: z.uuid(),
  workspaceId: z.uuid(),
})

export type CommissionRequestContextValues = z.infer<typeof commissionRequestContextSchema>
export type CommissionRequestContext = RequestContext<CommissionRequestContextValues>

export function createCommissionRequestContext(
  scope: CommissionScope,
  referenceTime: Date,
): CommissionRequestContext {
  const ctx = new RequestContext<CommissionRequestContextValues>()
  ctx.set('briefVersion', scope.briefVersion)
  ctx.set('commissionId', scope.commissionId)
  ctx.set('referenceTimeIso', referenceTime.toISOString())
  ctx.set('runId', scope.runId)
  ctx.set('workspaceId', scope.workspaceId)
  if (scope.clarificationId !== undefined) {
    ctx.set('clarificationId', scope.clarificationId)
  }
  if (scope.replyRevision !== undefined) {
    ctx.set('replyRevision', scope.replyRevision)
  }
  return ctx
}

export function readCommissionRequestContext(requestContext: {
  get: <K extends keyof CommissionRequestContextValues>(key: K) => CommissionRequestContextValues[K]
}): {
  referenceTime: Date
  scope: CommissionScope
} {
  const parsed = commissionRequestContextSchema.parse({
    briefVersion: requestContext.get('briefVersion'),
    clarificationId: requestContext.get('clarificationId'),
    commissionId: requestContext.get('commissionId'),
    referenceTimeIso: requestContext.get('referenceTimeIso'),
    replyRevision: requestContext.get('replyRevision'),
    runId: requestContext.get('runId'),
    workspaceId: requestContext.get('workspaceId'),
  })

  const scope: CommissionScope = {
    briefVersion: parsed.briefVersion,
    commissionId: parsed.commissionId,
    runId: parsed.runId,
    workspaceId: parsed.workspaceId,
    ...(parsed.clarificationId !== undefined ? { clarificationId: parsed.clarificationId } : {}),
    ...(parsed.replyRevision !== undefined ? { replyRevision: parsed.replyRevision } : {}),
  }

  return {
    referenceTime: new Date(parsed.referenceTimeIso),
    scope,
  }
}
