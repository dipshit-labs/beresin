import type { ReactNode } from 'react'

import { WorkspaceGuard } from '@/features/workspace/workspace-guard'

export default function WorkspaceLayout({ children }: { readonly children: ReactNode }) {
  return <WorkspaceGuard>{children}</WorkspaceGuard>
}
