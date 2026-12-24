'use client'

import type { ReactNode } from 'react'

import type { ApiTransport, DesignerSession, Workspace } from '@/lib/api'

import { usePathname, useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { ErrorState, Skeleton, SkeletonCard, useToast } from '@/components/ui'
import { getApiClient, isApiError, normalizeApiError } from '@/lib/api'

import { WorkspaceContext } from './workspace-context'

export interface WorkspaceGuardProps {
  readonly api?: ApiTransport
  readonly children: ReactNode
  readonly onRedirectToLogin?: (loginUrl: string) => void
}

type GuardState =
  | { readonly status: 'loading' }
  | { readonly status: 'redirecting' }
  | {
      readonly code: string
      readonly message: string
      readonly status: 'error'
      readonly title: string
    }
  | { readonly session: DesignerSession; readonly status: 'ready'; readonly workspace: Workspace }

function WorkspaceGuardSkeleton() {
  return (
    <div aria-busy="true" className="bg-surface-canvas flex min-h-dvh" role="status">
      <span className="sr-only">Memeriksa sesi ruang kerja desainer…</span>
      <aside className="border-border-subtle bg-surface-card hidden w-64 shrink-0 flex-col gap-5 border-r p-5 lg:flex">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-16 w-full rounded-xl" />
        <div className="space-y-2">
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-9 w-full rounded-lg" />
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-6 p-6 lg:p-8">
        <div className="space-y-2">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    </div>
  )
}

/**
 * Client-side session boundary for `/workspace/*`.
 *
 * Because the `designer_session` cookie uses `Path=/api/v1` (see
 * `contracts/http/v1/paths/catalog.yaml#/designerSession`), browsers do not send it on HTML
 * document requests to `/workspace/*`. This boundary verifies the session via `GET
 * /api/v1/designer/session` (`credentials: 'include'`) and loads the Designer's 1:1 Workspace
 * before rendering nested routes.
 */
export function WorkspaceGuard({ api, children, onRedirectToLogin }: WorkspaceGuardProps) {
  const router = useRouter()
  const pathname = usePathname()
  const { toast } = useToast()
  const client = api ?? getApiClient()

  const [state, setState] = useState<GuardState>({ status: 'loading' })
  const [reloadCount, setReloadCount] = useState(0)
  const [signingOut, setSigningOut] = useState(false)
  const pathnameRef = useRef(pathname)
  const stateVersionRef = useRef(0)

  useEffect(() => {
    pathnameRef.current = pathname
  }, [pathname])

  const redirectToLogin = useCallback(
    (includeNext: boolean) => {
      const currentPath = pathnameRef.current
      const nextParam =
        includeNext && currentPath && currentPath.startsWith('/workspace')
          ? `?next=${encodeURIComponent(currentPath)}`
          : ''
      const loginUrl = `/login${nextParam}`
      if (onRedirectToLogin) {
        onRedirectToLogin(loginUrl)
      } else {
        router.replace(loginUrl)
      }
    },
    [onRedirectToLogin, router],
  )

  useEffect(() => {
    let cancelled = false
    const capturedVersion = stateVersionRef.current

    async function verifySession() {
      try {
        const session = await client.getDesignerSession()
        const workspace = await client.getWorkspace()
        if (cancelled || capturedVersion !== stateVersionRef.current) {
          return
        }
        if (workspace.id !== session.workspaceId) {
          setState({
            code: 'workspace_session_mismatch',
            status: 'error',
            title: 'Sesi ruang kerja tidak sinkron',
            message:
              'Sesi akun desainer berubah saat memuat ruang kerja. Muat ulang halaman untuk menyelaraskan sesi aktif.',
          })
          return
        }
        setState({ session, status: 'ready', workspace })
      } catch (error) {
        if (cancelled || capturedVersion !== stateVersionRef.current) {
          return
        }
        if (isApiError(error) && error.status === 401) {
          setState({ status: 'redirecting' })
          redirectToLogin(true)
          return
        }

        const normalized = normalizeApiError(error, 'workspace')
        setState({
          code: normalized.code,
          message: normalized.message,
          status: 'error',
          title: normalized.title,
        })
      }
    }

    void verifySession()
    return () => {
      cancelled = true
    }
  }, [client, redirectToLogin, reloadCount])

  const setWorkspace = useCallback((workspace: Workspace) => {
    stateVersionRef.current += 1
    setState(prev => (prev.status === 'ready' ? { ...prev, workspace } : prev))
  }, [])

  const refreshWorkspace = useCallback(async () => {
    const capturedVersion = stateVersionRef.current
    try {
      const workspace = await client.getWorkspace()
      if (capturedVersion !== stateVersionRef.current) {
        return
      }
      setWorkspace(workspace)
    } catch (error) {
      if (capturedVersion !== stateVersionRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        stateVersionRef.current += 1
        setState({ status: 'redirecting' })
        redirectToLogin(true)
      }
    }
  }, [client, redirectToLogin, setWorkspace])

  const signOut = useCallback(async () => {
    setSigningOut(true)
    try {
      await client.signOutDesigner()
      stateVersionRef.current += 1
      toast({
        description: 'Sesi desainer telah diakhiri dengan aman.',
        title: 'Berhasil keluar',
        variant: 'info',
      })
      setState({ status: 'redirecting' })
      redirectToLogin(false)
    } catch (error) {
      if (isApiError(error) && error.status === 401) {
        stateVersionRef.current += 1
        setState({ status: 'redirecting' })
        redirectToLogin(false)
        return
      }
      const normalized = normalizeApiError(error, 'auth')
      toast({
        description: normalized.message,
        title: normalized.title,
        variant: 'danger',
      })
    } finally {
      setSigningOut(false)
    }
  }, [client, redirectToLogin, toast])

  const contextValue = useMemo(() => {
    if (state.status !== 'ready') {
      return null
    }
    return {
      api: client,
      refreshWorkspace,
      session: state.session,
      setWorkspace,
      signingOut,
      signOut,
      workspace: state.workspace,
    }
  }, [client, refreshWorkspace, setWorkspace, signOut, signingOut, state])

  if (state.status === 'loading' || state.status === 'redirecting') {
    return <WorkspaceGuardSkeleton />
  }

  if (state.status === 'error') {
    return (
      <div className="bg-surface-canvas flex min-h-dvh items-center justify-center px-4 py-12">
        <div className="w-full max-w-lg">
          <ErrorState
            description={state.message}
            errorCode={state.code}
            title={state.title}
            onRetry={() => {
              setState({ status: 'loading' })
              setReloadCount(count => count + 1)
            }}
          />
        </div>
      </div>
    )
  }

  if (!contextValue) {
    return <WorkspaceGuardSkeleton />
  }

  return <WorkspaceContext.Provider value={contextValue}>{children}</WorkspaceContext.Provider>
}
