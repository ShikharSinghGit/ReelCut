import { create } from 'zustand';
import { toAppError, type JobProgress, type MediaId } from '@reelai/shared-types';
import type { AnalysisKind } from '@/lib/analysis-runner';

export type AnalysisStatus = 'queued' | 'running' | 'done' | 'error';

export interface AnalysisJob {
  mediaId: MediaId;
  kind: AnalysisKind;
  /** Re-analyse even when a current result is stored. */
  force: boolean;
  status: AnalysisStatus;
  fraction: number | null;
  stage: string;
  error: string | null;
}

export interface AnalysisDeps {
  run: (kind: AnalysisKind, mediaId: MediaId, options: { signal: AbortSignal; force: boolean; onProgress: (p: JobProgress) => void }) => Promise<void>;
  /** Called after each successful job, e.g. to refresh queries. */
  onDone: (kind: AnalysisKind, mediaId: MediaId) => void;
}

interface AnalysisState {
  jobs: Record<string, AnalysisJob>;
  /** Queues analyses. Media already queued or running is skipped; finished or failed jobs run again. */
  enqueue: (items: { mediaId: MediaId; kind: AnalysisKind; force?: boolean }[]) => void;
  cancel: (mediaId: MediaId) => void;
  cancelAll: () => void;
  /** Forgets finished and failed jobs, e.g. when leaving a project. */
  clearSettled: () => void;
}

/** One job per kind at a time: at most one audio worker and one video worker, so memory stays bounded. */
const MAX_PER_KIND = 1;
const controllers = new Map<MediaId, AbortController>();
let deps: AnalysisDeps | null = null;

export function configureAnalysisDeps(next: AnalysisDeps): void {
  deps = next;
}

export const useAnalysisStore = create<AnalysisState>((set, get) => {
  const patch = (mediaId: MediaId, change: Partial<AnalysisJob>) => {
    const job = get().jobs[mediaId];
    if (job) set({ jobs: { ...get().jobs, [mediaId]: { ...job, ...change } } });
  };

  const pump = () => {
    if (!deps) return;
    const jobs = Object.values(get().jobs);
    for (const kind of ['audio', 'video'] as const) {
      const running = jobs.filter((j) => j.kind === kind && j.status === 'running').length;
      const next = jobs.filter((j) => j.kind === kind && j.status === 'queued').slice(0, Math.max(0, MAX_PER_KIND - running));
      for (const job of next) void run(job, deps);
    }
  };

  const run = async (job: AnalysisJob, pipeline: AnalysisDeps) => {
    const controller = new AbortController();
    controllers.set(job.mediaId, controller);
    patch(job.mediaId, { status: 'running', fraction: 0, stage: 'Starting', error: null });
    try {
      await pipeline.run(job.kind, job.mediaId, {
        signal: controller.signal,
        force: job.force,
        onProgress: (p) => {
          if (!controller.signal.aborted) patch(job.mediaId, { fraction: p.fraction, stage: p.stage });
        },
      });
      if (!controller.signal.aborted) {
        patch(job.mediaId, { status: 'done', fraction: 1, stage: 'Done' });
        pipeline.onDone(job.kind, job.mediaId);
      }
    } catch (error) {
      if (!controller.signal.aborted) patch(job.mediaId, { status: 'error', error: toAppError(error).message });
    } finally {
      if (controllers.get(job.mediaId) === controller) controllers.delete(job.mediaId);
      pump();
    }
  };

  const remove = (mediaId: MediaId) => {
    controllers.get(mediaId)?.abort();
    controllers.delete(mediaId);
    const { [mediaId]: _removed, ...rest } = get().jobs;
    set({ jobs: rest });
  };

  return {
    jobs: {},
    enqueue: (items) => {
      const jobs = { ...get().jobs };
      for (const { mediaId, kind, force = false } of items) {
        const existing = jobs[mediaId];
        if (existing && (existing.status === 'queued' || existing.status === 'running')) continue;
        jobs[mediaId] = { mediaId, kind, force, status: 'queued', fraction: null, stage: 'Waiting', error: null };
      }
      set({ jobs });
      pump();
    },
    cancel: (mediaId) => {
      remove(mediaId);
      pump();
    },
    cancelAll: () => {
      for (const job of Object.values(get().jobs)) if (job.status === 'queued' || job.status === 'running') remove(job.mediaId);
    },
    clearSettled: () => {
      const jobs = Object.fromEntries(Object.entries(get().jobs).filter(([, j]) => j.status === 'queued' || j.status === 'running'));
      set({ jobs });
    },
  };
});

export const isActive = (job: AnalysisJob | undefined): boolean => job?.status === 'queued' || job?.status === 'running';
