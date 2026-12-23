import type { Metadata } from 'next'

import { PublicServiceDetailView } from '@/features/public-catalog/public-service-detail-view'

interface PublicServiceDetailPageProps {
  readonly params: Promise<{
    readonly designerSlug: string
    readonly serviceSlug: string
  }>
}

export async function generateMetadata({
  params,
}: PublicServiceDetailPageProps): Promise<Metadata> {
  const { designerSlug, serviceSlug } = await params
  return {
    description: `Detail layanan ${serviceSlug} dari @${designerSlug}, termasuk contoh karya, harga mulai, aturan layanan, dan status penerimaan.`,
    title: `${serviceSlug} · @${designerSlug}`,
  }
}

export default async function PublicServiceDetailPage({ params }: PublicServiceDetailPageProps) {
  const { designerSlug, serviceSlug } = await params
  return <PublicServiceDetailView designerSlug={designerSlug} serviceSlug={serviceSlug} />
}
