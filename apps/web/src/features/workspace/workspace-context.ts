'use client'

import type { ApiTransport, DesignerSession, Workspace } from '@/lib/api'

import { createContext, useContext } from 'react'

export interface WorkspaceContextValue {
  readonly api: ApiTransport
  readonly refreshWorkspace: () => Promise<void>
  readonly session: DesignerSession
  readonly setWorkspace: (workspace: Workspace) => void
  readonly signOut: () => Promise<void>
  readonly signingOut: boolean
  readonly workspace: Workspace
}

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

export function useWorkspace(): WorkspaceContextValue {
  const context = useContext(WorkspaceContext)
  if (!context) {
    throw new Error('useWorkspace hanya dapat digunakan di dalam WorkspaceGuard.')
  }
  return context
}
