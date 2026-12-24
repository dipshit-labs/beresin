import type { Metadata } from 'next'

import { PublicDesignerCatalogView } from '@/features/public-catalog/public-designer-catalog-view'

interface DesignerCatalogPageProps {
  readonly params: Promise<{ readonly designerSlug: string }>
}

export async function generateMetadata({ params }: DesignerCatalogPageProps): Promise<Metadata> {
  const { designerSlug } = await params
  return {
    description: `Daftar layanan publik, harga mulai, contoh karya, dan status penerimaan dari @${designerSlug}.`,
    title: `Katalog @${designerSlug}`,
  }
}

export default async function PublicDesignerCatalogPage({ params }: DesignerCatalogPageProps) {
  const { designerSlug } = await params
  return <PublicDesignerCatalogView designerSlug={designerSlug} />
}
