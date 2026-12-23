import type { Metadata } from 'next'

import { GuestVerificationView } from '@/features/guest-portal/guest-verification-view'

interface CommissionVerifyPageProps {
  readonly params: Promise<{
    readonly commissionId: string
  }>
  readonly searchParams: Promise<{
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

export default async function CommissionVerifyPage({
  params,
  searchParams,
}: CommissionVerifyPageProps) {
  const { commissionId } = await params
  const resolvedSearch = await searchParams
  const token = resolveSingleParam(resolvedSearch.token)

  return <GuestVerificationView commissionId={commissionId} token={token} />
}
