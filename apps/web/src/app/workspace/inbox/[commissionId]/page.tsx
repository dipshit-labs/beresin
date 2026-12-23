import { CommissionDetailView } from '@/features/workspace/inbox/commission-detail-view'

export default async function WorkspaceInboxDetailPage({
  params,
}: {
  readonly params: Promise<{ readonly commissionId: string }>
}) {
  const { commissionId } = await params
  return <CommissionDetailView commissionId={commissionId} />
}
