import type { Metadata } from 'next'

import { DemoLauncherView } from '@/features/demo/demo-launcher-view'

export const metadata: Metadata = {
  title: 'Peluncur Demo',
  description:
    'Peluncur demo interaktif Beresin tanpa pendaftaran untuk mencoba peran Desainer dan Klien pada ruang kerja demo terisolasi.',
}

export default function DemoPage() {
  return <DemoLauncherView />
}
