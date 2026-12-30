import { QueryClient } from '@tanstack/react-query'

import { isApiError } from '@/lib/api/problem'
import { classifyHttpV2Problem } from '@/lib/api/v2-problem'

export const ANONYMOUS_SESSION_SCOPE = 'anonymous'
export const SESSION_QUERY_ROOT_KEY = ['v2', 'session'] as const
export const PUBLIC_QUERY_ROOT_KEY = ['v2', 'public'] as const

export function shouldRetryHttpV2Query(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1 || !isApiError(error)) {
    return false
  }
  const summary = classifyHttpV2Problem(error)
  return summary.category === 'network' || summary.category === 'unavailable'
}

export function createSessionScopedKey(
  sessionScope: string,
  domain: string,
  ...parts: readonly unknown[]
): readonly unknown[] {
  const normalizedScope = sessionScope.trim() || ANONYMOUS_SESSION_SCOPE
  return [...SESSION_QUERY_ROOT_KEY, normalizedScope, domain, ...parts] as const
}

export function createPublicQueryKey(
  domain: string,
  ...parts: readonly unknown[]
): readonly unknown[] {
  return [...PUBLIC_QUERY_ROOT_KEY, domain, ...parts] as const
}

export function clearSessionQueryCache(queryClient: QueryClient): void {
  void queryClient.cancelQueries({ queryKey: SESSION_QUERY_ROOT_KEY })
  queryClient.removeQueries({ queryKey: SESSION_QUERY_ROOT_KEY })
  queryClient.getMutationCache().clear()
}

export function createAppQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      mutations: {
        retry: false,
      },
      queries: {
        gcTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        retry: shouldRetryHttpV2Query,
        staleTime: 30_000,
      },
    },
  })
}
