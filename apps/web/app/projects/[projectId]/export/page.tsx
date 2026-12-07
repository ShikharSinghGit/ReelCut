import type { ProjectId } from '@reelai/shared-types';
import { ExportStudio } from '@/features/export/export-studio';

export default async function ExportPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ExportStudio projectId={projectId as ProjectId} />;
}
