import type { Metadata } from 'next'

import { PublicBriefFormView } from '@/features/brief/public-brief-form-view'

interface PublicBriefPageProps {
  readonly params: Promise<{
    readonly designerSlug: string
    readonly serviceSlug: string
  }>
}

export async function generateMetadata({ params }: PublicBriefPageProps): Promise<Metadata> {
  const { designerSlug, serviceSlug } = await params
  return {
    description: `Ajukan brief singkat untuk layanan ${serviceSlug} dari @${designerSlug}. Mengirim brief belum mengonfirmasi pemesanan.`,
    title: `Ajukan brief · ${serviceSlug} · @${designerSlug}`,
  }
}

export default async function PublicBriefPage({ params }: PublicBriefPageProps) {
  const { designerSlug, serviceSlug } = await params
  return <PublicBriefFormView designerSlug={designerSlug} serviceSlug={serviceSlug} />
}
