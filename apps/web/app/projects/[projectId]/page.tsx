import type { ProjectId } from '@reelai/shared-types';
import { ProjectOverview } from '@/features/project-overview/project-overview';

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ProjectOverview projectId={projectId as ProjectId} />;
}
