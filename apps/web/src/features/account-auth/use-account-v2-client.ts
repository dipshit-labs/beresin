'use client'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { useMemo } from 'react'

import { createAccountV2Transport } from '@/lib/api/account-v2'
import { useHttpV2Transport } from '@/providers'

let latestAccountAuthOperationSeq = 0

/**
 * Marks the start of a new Account auth state mutation (sign-in, sign-out, verification, or
 * password reset) so stale responses from superseded in-flight requests cannot overwrite newer
 * shared session state.
 */
export function beginAccountAuthOperation(): number {
  latestAccountAuthOperationSeq += 1
  return latestAccountAuthOperationSeq
}

/**
 * Reports whether `operationId` is still the latest Account auth state mutation.
 */
export function isLatestAccountAuthOperation(operationId: number): boolean {
  return operationId === latestAccountAuthOperationSeq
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
