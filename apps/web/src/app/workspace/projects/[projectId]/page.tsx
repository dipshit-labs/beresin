import { ProjectDetailView } from '@/features/workspace/projects/project-detail-view'

export default async function WorkspaceProjectDetailPage({
  params,
}: {
  readonly params: Promise<{ readonly projectId: string }>
}) {
  const { projectId } = await params
  return <ProjectDetailView projectId={projectId} />
}
