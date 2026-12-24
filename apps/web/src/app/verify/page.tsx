import type { Metadata } from 'next'

import { GuestVerificationView } from '@/features/guest-portal/guest-verification-view'

interface GenericVerifyPageProps {
  readonly searchParams: Promise<{
    readonly commissionId?: string | string[]
    readonly token?: string | string[]
  }>
}

export const metadata: Metadata = {
  referrer: 'no-referrer',
  title: 'Verifikasi Tautan Komisi',
  description:
    'Verifikasi tautan akses sekali pakai (berlaku 15 menit) untuk portal komisi privat.',
}

function resolveSingleParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

export default async function GenericVerifyPage({ searchParams }: GenericVerifyPageProps) {
  const resolvedSearch = await searchParams
  const commissionId = resolveSingleParam(resolvedSearch.commissionId)
  const token = resolveSingleParam(resolvedSearch.token)

  return <GuestVerificationView commissionId={commissionId} token={token} />
}
