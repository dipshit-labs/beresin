'use client'

import type { ReactNode } from 'react'

import type { SessionBoundaryContextValue } from './session-boundary-context'
import type {
  HttpV2RequestOptions,
  HttpV2Transport,
  SessionExpiryEvent,
} from '@/lib/api/http-v2-transport'

import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { createHttpV2Transport } from '@/lib/api/http-v2-transport'

import { ANONYMOUS_SESSION_SCOPE, clearSessionQueryCache } from './query-client'
import { SessionBoundaryContext } from './session-boundary-context'

export interface SessionBoundaryProviderProps {
  readonly baseUrl?: string
  readonly children: ReactNode
  readonly fetchImpl?: typeof fetch
  readonly initialSessionScope?: string
  readonly onSessionExpired?: (event: SessionExpiryEvent) => void
}

/**
 * Coordinates client-side TanStack Query cache isolation across Account session boundaries.
 * Authorization and session validity remain solely in the Go backend.
 */
export function SessionBoundaryProvider({
  baseUrl,
  children,
  fetchImpl,
  initialSessionScope = ANONYMOUS_SESSION_SCOPE,
  onSessionExpired,
}: SessionBoundaryProviderProps) {
  const queryClient = useQueryClient()
  const initialScope = initialSessionScope.trim() || ANONYMOUS_SESSION_SCOPE
  const [sessionScope, setSessionScope] = useState<string>(initialScope)
  const [lastExpiryEvent, setLastExpiryEvent] = useState<SessionExpiryEvent | null>(null)

  const scopeRef = useRef(initialScope)
  const generationRef = useRef(0)
  const onSessionExpiredRef = useRef(onSessionExpired)

  useEffect(() => {
    onSessionExpiredRef.current = onSessionExpired
  }, [onSessionExpired])

  const clearSessionBoundary = useCallback(
    (expiryEvent?: SessionExpiryEvent) => {
      generationRef.current += 1
      clearSessionQueryCache(queryClient)
      scopeRef.current = ANONYMOUS_SESSION_SCOPE
      setSessionScope(ANONYMOUS_SESSION_SCOPE)
      setLastExpiryEvent(expiryEvent ?? null)
    },
    [queryClient],
  )

  const activateSessionScope = useCallback(
    (nextScope: string) => {
      const normalized = nextScope.trim() || ANONYMOUS_SESSION_SCOPE
      if (scopeRef.current !== normalized) {
        generationRef.current += 1
        clearSessionQueryCache(queryClient)
      }
      scopeRef.current = normalized
      setSessionScope(normalized)
      setLastExpiryEvent(null)
    },
    [queryClient],
  )

  const acknowledgeSessionExpiry = useCallback(() => {
    setLastExpiryEvent(null)
  }, [])

  const transport = useMemo<HttpV2Transport>(() => {
    function dispatch<TResponse>(req: HttpV2RequestOptions<TResponse>): Promise<TResponse> {
      const requestGeneration = generationRef.current
      const hadActiveSession = scopeRef.current !== ANONYMOUS_SESSION_SCOPE
      const scopedTransport = createHttpV2Transport({
        baseUrl,
        fetchImpl,
        onSessionExpired: event => {
          if (!hadActiveSession || requestGeneration !== generationRef.current) {
            return
          }
          clearSessionBoundary(event)
          onSessionExpiredRef.current?.(event)
        },
      })
      return scopedTransport.request(req)
    }

    return {
      request: dispatch,
      delete: (path, reqOptions) => dispatch({ ...reqOptions, method: 'DELETE', path }),
      get: (path, reqOptions) => dispatch({ ...reqOptions, method: 'GET', path }),
      patch: (path, body, reqOptions) => dispatch({ ...reqOptions, body, method: 'PATCH', path }),
      post: (path, body, reqOptions) => dispatch({ ...reqOptions, body, method: 'POST', path }),
      put: (path, body, reqOptions) => dispatch({ ...reqOptions, body, method: 'PUT', path }),
    }
  }, [baseUrl, clearSessionBoundary, fetchImpl])

  const value = useMemo<SessionBoundaryContextValue>(
    () => ({
      acknowledgeSessionExpiry,
      activateSessionScope,
      clearSessionBoundary,
      lastExpiryEvent,
      sessionScope,
      transport,
    }),
    [
      acknowledgeSessionExpiry,
      activateSessionScope,
      clearSessionBoundary,
      lastExpiryEvent,
      sessionScope,
      transport,
    ],
  )

  return <SessionBoundaryContext.Provider value={value}>{children}</SessionBoundaryContext.Provider>
}
