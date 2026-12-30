import type { ReactNode } from 'react'

import { m01Figtree, m01Nunito } from '@/features/account-auth/m01-fonts'

export default function DashboardLayout({ children }: { readonly children: ReactNode }) {
  return <div className={`${m01Nunito.variable} ${m01Figtree.variable} min-h-dvh`}>{children}</div>
}
