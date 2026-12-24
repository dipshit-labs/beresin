import type { Metadata } from 'next'

import { GuestCommissionPortalView } from '@/features/guest-portal/guest-commission-portal-view'
import { GuestVerificationView } from '@/features/guest-portal/guest-verification-view'

interface CommissionPortalPageProps {
  readonly params: Promise<{
    readonly commissionId: string
  }>
  readonly searchParams: Promise<{
    readonly token?: string | string[]
  }>
}

export const metadata: Metadata = {
  referrer: 'no-referrer',
  title: 'Portal Komisi Privat',
  description:
    'Portal komisi privat untuk tamu terverifikasi. Meninjau brief asli, lampiran, klarifikasi, dan Proposal resmi.',
}

function resolveSingleParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function CommissionPortalPage({
  params,
  searchParams,
}: CommissionPortalPageProps) {
  const { commissionId } = await params
  const resolvedSearch = await searchParams
  const token = resolveSingleParam(resolvedSearch.token)

  if (token) {
    return <GuestVerificationView commissionId={commissionId} token={token} />
  }

  return <GuestCommissionPortalView commissionId={commissionId} />
}
