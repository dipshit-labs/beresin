import type { Metadata } from 'next'

import { ServiceCatalogView } from '@/features/workspace/services/service-catalog-view'

export const metadata: Metadata = {
  title: 'Katalog Layanan',
  description:
    'Kelola layanan aktif, arsip, harga, aturan layanan, pertanyaan brief, dan contoh karya.',
}

export default function WorkspaceServicesPage() {
  return <ServiceCatalogView />
}
