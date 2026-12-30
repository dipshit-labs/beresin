import type { ReactNode } from 'react'

import { m04Figtree, m04Nunito } from '@/features/service-authoring/m04-fonts'

export default function StudioServicesLayout({ children }: { readonly children: ReactNode }) {
  return <div className={`${m04Nunito.variable} ${m04Figtree.variable} min-h-dvh`}>{children}</div>
}
