import type { ApiTransport } from './transport'

import { createHttpApiTransport } from './http-transport'
import { createMockApiTransport } from './mock-transport'

export type ApiMode = 'live' | 'mock'

/**
 * Determine the API transport mode from `NEXT_PUBLIC_API_MODE`. Mock mode is strictly opt-in
 * (`NEXT_PUBLIC_API_MODE=mock`). Live mode never falls back silently to mock data when requests
 * fail.
 */
export function resolveApiMode(
  rawValue: string | undefined = process.env.NEXT_PUBLIC_API_MODE,
): ApiMode {
  return rawValue?.trim().toLowerCase() === 'mock' ? 'mock' : 'live'
}

export function isMockApiMode(): boolean {
  return resolveApiMode() === 'mock'
}

let cachedDefaultClient: ApiTransport | null = null

export function getApiClient(): ApiTransport {
  if (!cachedDefaultClient) {
    cachedDefaultClient =
      resolveApiMode() === 'mock'
        ? createMockApiTransport({ persistSession: true })
        : createHttpApiTransport()
  }
  return cachedDefaultClient
}
