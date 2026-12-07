'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MediaId, Project, ProjectId } from '@reelai/shared-types';
import { applyPlannerOp, clearRejections, readiness } from '@/lib/ai-edit';
import type { PlannerOp } from '@/lib/planner-protocol';
import { getFrame } from '@/lib/frame-grabber';
import { describeError } from '@/lib/import-pipeline';
import { getServices } from '@/lib/services';
import { toast } from '@/stores/toast-store';

export function useReadiness(project: Project) {
  return useQuery({
    queryKey: ['ai-readiness', project.id, project.revision],
    queryFn: async () => readiness((await getServices()).repo, project),
  });
}

export type AiCommand = Exclude<PlannerOp, { op: 'moments' }>;

/** Runs AI edit operations one at a time, saving each as a version. */
export function useAiEditActions(projectId: ProjectId) {
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['project', projectId] }),
      qc.invalidateQueries({ queryKey: ['projects'] }),
    ]);
  const op = useMutation({
    mutationFn: (command: AiCommand) => applyPlannerOp(projectId, command),
    onSuccess: async ({ note }) => {
      await refresh();
      if (note) toast.info(note);
    },
    onError: (error) => toast.error(describeError(error)),
  });
  const reset = useMutation({
    mutationFn: () => clearRejections(projectId),
    onSuccess: async () => {
      await refresh();
      toast.success('Rejected footage can be picked again.');
    },
    onError: (error) => toast.error(describeError(error)),
  });
  return { run: op.mutate, pending: op.isPending ? op.variables : null, busy: op.isPending || reset.isPending, clearRejections: reset.mutate };
}

/** Object-URL-ready frame for a shot thumbnail. */
export function useFrame(mediaId: MediaId, time: number, width = 160) {
  return useQuery({
    queryKey: ['frame', mediaId, Math.round(time * 10) / 10, width],
    queryFn: () => getFrame(mediaId, time, width),
    staleTime: Infinity,
    gcTime: 10 * 60_000,
    retry: false,
  });
}
