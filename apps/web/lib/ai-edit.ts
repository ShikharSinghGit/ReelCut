import { mergeAiTimeline, PLANNER_VERSION } from '@reelai/ai-engine';
import {
  AppError,
  DEFAULT_PLANNER_PREFERENCES,
  type EditPlan,
  type MediaId,
  type PlannerInput,
  type Project,
  type ProjectId,
  type VideoAnalysis,
} from '@reelai/shared-types';
import type { ProjectRepository } from '@reelai/storage-engine';
import type { PlannerOp, PlannerRequest, PlannerResult } from './planner-protocol';
import { getServices } from './services';
import { runWorkerJob } from './worker-job';

export interface Readiness {
  videosTotal: number;
  videosAnalysed: number;
  hasMusic: boolean;
  musicAnalysed: boolean;
  /**
   * Ready when every clip and the music are analysed. Generating earlier would
   * silently leave out clips still being analysed.
   */
  ready: boolean;
  /** Media ids still to analyse. */
  pending: { mediaId: MediaId; kind: 'audio' | 'video' }[];
}

export async function readiness(repo: ProjectRepository, project: Project): Promise<Readiness> {
  const analysed = await Promise.all(project.videoIds.map(async (id) => ((await repo.getVideoAnalysis(id)) ? id : null)));
  const videosAnalysed = analysed.filter(Boolean).length;
  const musicAnalysed = project.musicId ? (await repo.getAudioAnalysis(project.musicId)) !== null : false;
  const pending = [
    ...project.videoIds.filter((id) => !analysed.includes(id)).map((mediaId) => ({ mediaId, kind: 'video' as const })),
    ...(project.musicId && !musicAnalysed ? [{ mediaId: project.musicId, kind: 'audio' as const }] : []),
  ];
  return {
    videosTotal: project.videoIds.length,
    videosAnalysed,
    hasMusic: project.musicId !== null,
    musicAnalysed,
    ready: videosAnalysed > 0 && pending.length === 0,
    pending,
  };
}

/** Planner input from what is stored: current settings, analyses, and the AI edit's rejections and seed. */
export async function loadPlannerInput(repo: ProjectRepository, project: Project): Promise<PlannerInput> {
  const media = new Map((await repo.listMedia(project.id)).map((m) => [m.id, m]));
  const videos: PlannerInput['videos'] = [];
  for (const id of project.videoIds) {
    const asset = media.get(id);
    const analysis: VideoAnalysis | null = asset ? await repo.getVideoAnalysis(id) : null;
    if (asset && analysis) videos.push({ asset, analysis });
  }
  const music = project.musicId ? await repo.getAudioAnalysis(project.musicId) : null;
  if (project.musicId && !music) throw new AppError('not-found', 'Analyse the music before generating an edit.');
  if (videos.length === 0) throw new AppError('not-found', 'Analyse at least one clip before generating an edit.');
  const ai = project.aiEdit;
  return {
    settings: project.settings,
    music,
    videos,
    excludedSegments: ai?.excludedSegments ?? [],
    locked: [],
    musicStart: null,
    durationSec: null,
    preferences: ai?.preferences ?? DEFAULT_PLANNER_PREFERENCES,
    seed: ai?.seed ?? 1,
  };
}

export function currentPlan(project: Project): EditPlan | null {
  const ai = project.aiEdit;
  if (!ai) return null;
  return { timeline: project.timeline, decisions: ai.decisions, musicStart: ai.musicStart, durationSec: ai.durationSec, warnings: ai.warnings };
}

/**
 * Reasons the stored edit no longer matches the project: clips or music
 * removed or replaced since it was generated.
 */
export function staleReasons(project: Project): string[] {
  const ai = project.aiEdit;
  if (!ai) return [];
  const reasons: string[] = [];
  const missing = new Set(ai.decisions.map((d) => d.mediaId).filter((id) => !project.videoIds.includes(id)));
  if (missing.size) reasons.push(`${missing.size} clip${missing.size === 1 ? ' it uses was' : 's it uses were'} removed`);
  if (ai.musicMediaId !== project.musicId) reasons.push(project.musicId ? 'the music changed' : 'the music was removed');
  return reasons;
}

const plannerWorker = () => new Worker(new URL('../workers/planner.worker.ts', import.meta.url), { type: 'module', name: 'planner' });

function runPlanner(request: PlannerRequest, signal?: AbortSignal): Promise<PlannerResult> {
  return runWorkerJob<PlannerRequest, PlannerResult>({ create: plannerWorker, request, signal, label: 'Planning' });
}

const LABELS: Record<PlannerOp['op'], string> = {
  plan: 'AI: generated edit',
  accept: 'AI: accepted a shot',
  'accept-all': 'AI: accepted the edit',
  reject: 'AI: rejected a shot',
  replace: 'AI: replaced a shot',
  'regenerate-range': 'AI: regenerated a section',
  restyle: 'AI: changed style',
  'more-energetic': 'AI: more energetic',
  'more-cinematic': 'AI: more cinematic',
  'favour-quality': 'AI: favoured quality',
  'sync-to-beats': 'AI: synced cuts to the beat',
  moments: '',
};

/**
 * Runs one planner operation in a worker against the latest stored project,
 * and saves the result as a new version. Every AI change can be undone from
 * the version history.
 */
export async function applyPlannerOp(projectId: ProjectId, command: Exclude<PlannerOp, { op: 'moments' }>): Promise<{ project: Project; note: string | null }> {
  const { repo } = await getServices();
  let project = await repo.getProject(projectId);
  let input = await loadPlannerInput(repo, project);
  // A fresh "Generate" gives a new variation each time; other operations build on the current seed.
  if (command.op === 'plan' && project.aiEdit) input = { ...input, seed: project.aiEdit.seed + 1 };
  const result = await runPlanner({ input, plan: command.op === 'plan' ? null : currentPlan(project), command });
  if (result.kind !== 'plan') throw new AppError('unknown', 'Unexpected planner result.');
  const { plan, input: used } = result;
  // Hand edits since the last version would otherwise have no restore point.
  if ((project.aiEdit?.manualEdits ?? 0) > 0) {
    project = await repo.saveProject(project, { snapshot: true, snapshotLabel: 'Editor: before AI change' });
  }
  const saved = await repo.saveProject(
    {
      ...project,
      settings: used.settings,
      // Rebuilds the AI tracks and keeps the user's own tracks and looks.
      timeline: mergeAiTimeline(project.timeline, plan.timeline),
      aiEdit: {
        plannerVersion: PLANNER_VERSION,
        seed: used.seed,
        musicMediaId: project.musicId,
        musicStart: plan.musicStart,
        durationSec: plan.durationSec,
        decisions: plan.decisions,
        excludedSegments: used.excludedSegments,
        preferences: used.preferences,
        warnings: plan.warnings,
        generatedAt: Date.now(),
        manualEdits: 0,
      },
    },
    { snapshot: true, snapshotLabel: LABELS[command.op] },
  );
  return { project: saved, note: result.note };
}

export async function findMoments(projectId: ProjectId, limit = 8) {
  const { repo } = await getServices();
  const project = await repo.getProject(projectId);
  const input = await loadPlannerInput(repo, project);
  const result = await runPlanner({ input, plan: null, command: { op: 'moments', limit } });
  if (result.kind !== 'moments') throw new AppError('unknown', 'Unexpected planner result.');
  return result.moments;
}

/** Forgets rejected footage, so it can be picked again. */
export async function clearRejections(projectId: ProjectId): Promise<Project> {
  const { repo } = await getServices();
  return repo.updateProject(projectId, (p) => (p.aiEdit ? { ...p, aiEdit: { ...p.aiEdit, excludedSegments: [] } } : p), {
    snapshot: true,
    snapshotLabel: 'AI: cleared rejected footage',
  });
}
