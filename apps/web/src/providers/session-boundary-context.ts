'use client'

import type { HttpV2Transport, SessionExpiryEvent } from '@/lib/api/http-v2-transport'

import { createContext, useContext } from 'react'

export interface SessionBoundaryContextValue {
  readonly acknowledgeSessionExpiry: () => void
  readonly activateSessionScope: (nextScope: string) => void
  readonly clearSessionBoundary: (expiryEvent?: SessionExpiryEvent) => void
  readonly lastExpiryEvent: SessionExpiryEvent | null
  readonly sessionScope: string
  readonly transport: HttpV2Transport
}

export const SessionBoundaryContext = createContext<SessionBoundaryContextValue | null>(null)

export function useSessionBoundary(): SessionBoundaryContextValue {
  const context = useContext(SessionBoundaryContext)
  if (!context) {
    throw new Error('useSessionBoundary must be used inside SessionBoundaryProvider.')
  }
  return context
}

export function useHttpV2Transport(): HttpV2Transport {
  return useSessionBoundary().transport
}
