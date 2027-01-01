'use client'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { useMemo } from 'react'

import { createAccountV2Transport } from '@/lib/api/account-v2'
import { useHttpV2Transport } from '@/providers'

let latestAccountAuthOperationSeq = 0
let sessionAuthMutationQueue: Promise<void> = Promise.resolve()

/**
 * Marks the start of a new Account auth state mutation (sign-in, sign-out, or password reset) so
 * stale responses from superseded in-flight requests cannot overwrite newer shared session state.
 */
export function beginAccountAuthOperation(): number {
  latestAccountAuthOperationSeq += 1
  return latestAccountAuthOperationSeq
}

/**
 * Reads the current Account auth operation sequence without advancing it (used by verification
 * flows that should reconcile unless a newer auth mutation supersedes them).
 */
export function getCurrentAccountAuthOperation(): number {
  return latestAccountAuthOperationSeq
}

/**
 * Reports whether `operationId` is still the latest Account auth state mutation.
 */
export function isLatestAccountAuthOperation(operationId: number): boolean {
  return operationId === latestAccountAuthOperationSeq
}

/**
 * Serializes cookie-mutating session requests (`DELETE /api/v2/session` and `POST
 * /api/v2/session/password`) at module level so overlapping sign-out and sign-in navigations cannot
 * apply `Set-Cookie` headers out of order. A failed request never locks subsequent calls.
 */
export function runSerializedSessionAuthMutation<T>(task: () => Promise<T>): Promise<T> {
  const next = sessionAuthMutationQueue.then(task, task)
  sessionAuthMutationQueue = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

/**
 * Returns an Account HTTP v2 client backed by the shared `SessionBoundaryProvider` transport, or an
 * explicit override supplied in unit/component tests.
 */
export function useAccountV2Client(api?: AccountV2Transport): AccountV2Transport {
  const sharedTransport = useHttpV2Transport()
  return useMemo(
    () => api ?? createAccountV2Transport({ transport: sharedTransport }),
    [api, sharedTransport],
  )
}
