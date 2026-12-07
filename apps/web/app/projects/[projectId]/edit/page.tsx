import type { ProjectId } from '@reelai/shared-types';
import { Editor } from '@/features/editor/editor';

export default async function EditorPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <Editor projectId={projectId as ProjectId} />;
}
