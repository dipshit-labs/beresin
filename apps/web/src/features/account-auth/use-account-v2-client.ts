'use client'

import type { AccountV2Transport } from '@/lib/api/account-v2'

import { useMemo } from 'react'

import { createAccountV2Transport } from '@/lib/api/account-v2'
import { useHttpV2Transport } from '@/providers'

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
