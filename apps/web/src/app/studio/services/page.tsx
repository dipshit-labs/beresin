import type { Metadata } from 'next'

import { ServiceAuthoringWorkspace } from '@/features/service-authoring/service-authoring-workspace'

export const metadata: Metadata = {
  title: 'Atur layanan',
  description:
    'Atur harga dasar, estimasi pengerjaan, grup pilihan add-on, pewarisan aturan workspace, dokumen ketentuan, dan preview klien.',
}

export default function StudioServicesPage() {
  return <ServiceAuthoringWorkspace />
}
