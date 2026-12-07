'use client';

import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AppError, toAppError, type MediaId, type MediaKind, type ProjectId, type ProjectSettings } from '@reelai/shared-types';
import { queryKeys } from '@/hooks/queries';
import { describeError, processMediaFile } from '@/lib/import-pipeline';
import { browserImportDeps } from '@/lib/media-deps';
import { getServices } from '@/lib/services';
import { toast } from '@/stores/toast-store';

function useInvalidateProject(id: ProjectId) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['project', id] }),
      qc.invalidateQueries({ queryKey: queryKeys.projects }),
      qc.invalidateQueries({ queryKey: queryKeys.storage }),
    ]);
}

export function useRenameProject(id: ProjectId) {
  const invalidate = useInvalidateProject(id);
  return useMutation({
    mutationFn: async (name: string) => (await getServices()).repo.renameProject(id, name),
    onSuccess: invalidate,
    onError: (e) => toast.error(describeError(e)),
  });
}

export function useUpdateSettings(id: ProjectId) {
  const invalidate = useInvalidateProject(id);
  return useMutation({
    mutationFn: async (settings: ProjectSettings) =>
      (await getServices()).repo.updateProject(id, (p) => ({ ...p, settings }), { snapshot: true, snapshotLabel: 'Settings changed' }),
    onSuccess: async () => {
      await invalidate();
      toast.success('Settings saved.');
    },
    onError: (e) => toast.error(describeError(e)),
  });
}

export function useSaveVersion(id: ProjectId) {
  const invalidate = useInvalidateProject(id);
  return useMutation({
    mutationFn: async (label: string | null) =>
      (await getServices()).repo.updateProject(id, (p) => p, { snapshot: true, snapshotLabel: label }),
    onSuccess: async () => {
      await invalidate();
      toast.success('Version saved.');
    },
    onError: (e) => toast.error(describeError(e)),
  });
}

export function useRestoreVersion(id: ProjectId) {
  const invalidate = useInvalidateProject(id);
  return useMutation({
    mutationFn: async (revision: number) => (await getServices()).repo.restoreSnapshot(id, revision),
    onSuccess: async (_, revision) => {
      await invalidate();
      toast.success(`Restored revision ${revision}.`);
    },
    onError: (e) => toast.error(describeError(e)),
  });
}

export function useRemoveMedia(id: ProjectId) {
  const invalidate = useInvalidateProject(id);
  return useMutation({
    mutationFn: async (mediaId: MediaId) => (await getServices()).repo.removeMedia(mediaId),
    onSuccess: invalidate,
    onError: (e) => toast.error(describeError(e)),
  });
}

export function useRelinkMedia(id: ProjectId) {
  const invalidate = useInvalidateProject(id);
  return useMutation({
    mutationFn: async ({ mediaId, file }: { mediaId: MediaId; file: File }) => (await getServices()).repo.relinkMedia(mediaId, file),
    onSuccess: async (asset) => {
      await invalidate();
      toast.success(`Re-linked "${asset.name}".`);
    },
    onError: (e) => toast.error(describeError(e)),
  });
}

export interface AddProgress {
  name: string;
  done: number;
  total: number;
}

/**
 * Imports files into an existing project one at a time: validate, probe in a
 * worker, thumbnail, store. Bad files are skipped and reported. The batch can
 * be cancelled between and during files.
 */
export function useAddMedia(id: ProjectId, currentVideoCount: number) {
  const invalidate = useInvalidateProject(id);
  const [progress, setProgress] = useState<AddProgress | null>(null);
  const controller = useRef<AbortController | null>(null);

  const add = async (files: File[], role: MediaKind) => {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    const limit = browserImportDeps.limits.maxVideosPerProject;
    const room = role === 'video' ? Math.max(0, limit - currentVideoCount) : 1;
    const batch = files.slice(0, room);
    if (batch.length < files.length) toast.error(`A project can hold up to ${limit} clips. ${files.length - batch.length} files were skipped.`);
    let added = 0;
    try {
      const { repo } = await getServices();
      for (const [index, file] of batch.entries()) {
        if (abort.signal.aborted) break;
        setProgress({ name: file.name, done: index, total: batch.length });
        try {
          const { metadata, mimeType, thumbnail } = await processMediaFile(file, role, browserImportDeps, abort.signal);
          await repo.addMedia({ projectId: id, role, file, metadata, mimeType, thumbnail });
          added += 1;
        } catch (error) {
          const appError = toAppError(error);
          if (appError.code === 'cancelled') break;
          toast.error(describeError(appError));
          if (appError.code === 'storage-quota') break;
        }
      }
    } catch (error) {
      toast.error(describeError(error));
    } finally {
      controller.current = null;
      setProgress(null);
      await invalidate();
      if (added > 0) toast.success(`Added ${added} ${role === 'audio' ? 'music track' : added === 1 ? 'clip' : 'clips'}.`);
    }
  };

  const cancel = () => controller.current?.abort(new AppError('cancelled', 'Import cancelled.'));
  return { add, cancel, progress };
}
