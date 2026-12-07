'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ProjectId } from '@reelai/shared-types';
import { deserializeProject, MAX_PROJECT_FILE_BYTES, serializeProject } from '@reelai/storage-engine';
import { queryKeys } from '@/hooks/queries';
import { downloadBlob, safeFilename } from '@/lib/download';
import { describeError } from '@/lib/import-pipeline';
import { getServices } from '@/lib/services';
import { toast } from '@/stores/toast-store';

export function useDeleteProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: ProjectId) => (await getServices()).repo.deleteProject(id),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: queryKeys.project(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
      void qc.invalidateQueries({ queryKey: queryKeys.storage });
      toast.success('Project deleted.');
    },
    onError: (error) => toast.error(describeError(error)),
  });
}

/** Downloads the project as a JSON file (no media) for backup or moving to another browser. */
export async function exportProjectFile(id: ProjectId): Promise<void> {
  try {
    const { repo } = await getServices();
    const project = await repo.getProject(id);
    const json = serializeProject(project, await repo.listMedia(id));
    downloadBlob(new Blob([json], { type: 'application/json' }), safeFilename(project.name, 'reelai.json'));
  } catch (error) {
    toast.error(describeError(error));
  }
}

export function useImportProjectFile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      if (file.size > MAX_PROJECT_FILE_BYTES) throw new Error('That file is too large to be a project file.');
      const { project, media } = deserializeProject(await file.text());
      await (await getServices()).repo.putImportedProject(project, media);
      return { project, mediaCount: media.length };
    },
    onSuccess: ({ mediaCount }) => {
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
      toast.success(mediaCount > 0 ? `Project imported. Re-link its ${mediaCount} media files to use them.` : 'Project imported.');
    },
    onError: (error) => toast.error(describeError(error)),
  });
}
