import type { Metadata } from 'next'

import { ServiceAuthoringWorkspace } from '@/features/service-authoring/service-authoring-workspace'

export const metadata: Metadata = {
  title: 'Atur layanan',
  description:
    'Atur harga dasar, estimasi pengerjaan, grup pilihan add-on, pewarisan aturan ruang kerja, dokumen ketentuan, dan pratinjau klien.',
}

export default function StudioServicesPage() {
  return <ServiceAuthoringWorkspace />
}
