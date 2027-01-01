'use client'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { useMemo } from 'react'

import { createAccountV2Transport } from '@/lib/api/account-v2'
import { useHttpV2Transport } from '@/providers'

let latestAccountAuthIntentSeq = 0
let committedSessionGeneration = 0
let sessionAuthMutationQueue: Promise<void> = Promise.resolve()

/**
 * Marks the start of a new user-initiated Account auth intent (sign-in, sign-out, or password
 * reset) so superseded flows skip stale local UI navigation/redirects without affecting committed
 * cookie/session ownership.
 */
export function beginAccountAuthIntent(): number {
  latestAccountAuthIntentSeq += 1
  return latestAccountAuthIntentSeq
}

/**
 * Reports whether `intentId` is still the latest user-initiated Account auth intent.
 */
export function isLatestAccountAuthIntent(intentId: number): boolean {
  return intentId === latestAccountAuthIntentSeq
}

/**
 * Advances the committed session generation when a cookie-mutating auth request actually commits
 * its session change inside the serialized mutation queue.
 */
export function recordCommittedSessionMutation(): number {
  committedSessionGeneration += 1
  return committedSessionGeneration
}

/**
 * Reads the current committed session generation without advancing it (used by verification flows
 * so delayed responses never clear a session committed by a newer auth mutation).
 */
export function getCommittedSessionGeneration(): number {
  return committedSessionGeneration
}

/**
 * Reports whether no newer cookie-mutating auth operation has committed since `generation`.
 */
export function isCommittedSessionGenerationCurrent(generation: number): boolean {
  return generation === committedSessionGeneration
}

/**
 * Serializes cookie-mutating session requests (`POST /api/v2/session/password`, `DELETE
 * /api/v2/session`, and `POST /api/v2/auth/password-reset/confirm`) along with their shared-session
 * reconciliation at module level so overlapping responses cannot apply `Set-Cookie` headers or
 * shared session boundaries out of order. Rejected promises never lock subsequent calls.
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
