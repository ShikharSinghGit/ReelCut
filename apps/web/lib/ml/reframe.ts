import { valueAt } from '@reelai/animation-engine';
import { reframeKeyframes, smoothPath, trackSubject, type PathPoint, type ReframeResult } from '@reelai/ml-engine';
import { AppError, type MediaAsset, type MediaClip, type VideoAnalysis } from '@reelai/shared-types';
import { getFrame } from '../frame-grabber';
import type { MlClient, MlProgress } from './client';

export type ReframeMode = 'ai' | 'basic';

export interface ReframeOutcome {
  result: ReframeResult;
  /** What the path was based on, for the message to the user. */
  basis: 'detection' | 'motion' | 'none';
  subject: string | null;
}

/** Display size of a video, with its rotation applied. */
export function displaySize(asset: MediaAsset): { width: number; height: number } {
  if (asset.metadata.kind !== 'video') throw new AppError('invalid-edit', 'Only video clips can be reframed.');
  const { width, height, rotation } = asset.metadata;
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/** Whether the output crops this clip at all: reframing only helps when part of the frame is hidden. */
export function needsReframe(asset: MediaAsset, output: { width: number; height: number }): boolean {
  const s = displaySize(asset);
  return Math.abs(s.width / s.height - output.width / output.height) > 0.02;
}

/** Motion-based path from the clip analysis (Phase 2): the centre of visual interest per segment. */
export function motionPath(analysis: VideoAnalysis | null, clip: MediaClip): PathPoint[] {
  if (!analysis) return [];
  return analysis.segments
    .filter((s) => s.subject && s.end > clip.sourceStart && s.start < clip.sourceEnd)
    .map((s) => ({ time: Math.min(clip.sourceEnd, Math.max(clip.sourceStart, (s.start + s.end) / 2)), cx: s.subject!.x, cy: s.subject!.y }));
}

/**
 * Works out where the subject is through a clip and returns position
 * keyframes that keep it in frame. AI mode samples frames at 2 per second
 * (up to 120) and runs the detector on this device; when it finds nothing,
 * or in basic mode, the motion-based centre from the clip analysis is used.
 */
export async function reframeClip(opts: {
  ml: MlClient | null;
  modelId: string;
  mode: ReframeMode;
  clip: MediaClip;
  asset: MediaAsset;
  analysis: VideoAnalysis | null;
  output: { width: number; height: number };
  signal?: AbortSignal;
  onProgress?: (p: MlProgress & { phase: 'frames' | 'model' | 'detect' }) => void;
}): Promise<ReframeOutcome> {
  const { clip, asset, output } = opts;
  const report = opts.onProgress ?? (() => undefined);
  const source = displaySize(asset);
  const scale = valueAt(clip.transform.scale, 0);
  let path: PathPoint[] = [];
  let basis: ReframeOutcome['basis'] = 'none';
  let subject: string | null = null;

  if (opts.mode === 'ai' && opts.ml) {
    const span = clip.sourceEnd - clip.sourceStart;
    const count = Math.min(120, Math.max(3, Math.round(span * 2)));
    const frames: { time: number; bitmap: ImageBitmap }[] = [];
    for (let i = 0; i < count; i++) {
      if (opts.signal?.aborted) throw new AppError('cancelled', 'Cancelled.');
      const time = clip.sourceStart + (span * (i + 0.5)) / count;
      frames.push({ time, bitmap: await createImageBitmap(await getFrame(asset.id, time, 320)) });
      report({ phase: 'frames', stage: 'work', fraction: (i + 1) / count, detail: '' });
    }
    await opts.ml.load(opts.modelId, (p) => report({ ...p, phase: 'model' }), opts.signal);
    const detections = await opts.ml.detect(opts.modelId, frames, (p) => report({ ...p, phase: 'detect' }), opts.signal);
    const tracked = trackSubject(detections);
    if (tracked) {
      path = tracked;
      basis = 'detection';
      const labels = detections.flatMap((f) => f.detections.filter((d) => d.score >= 0.5).map((d) => d.label));
      subject = labels.includes('person') ? 'person' : (labels[0] ?? null);
    }
  }
  if (path.length === 0) {
    path = motionPath(opts.analysis, clip);
    if (path.length) basis = 'motion';
  }
  if (path.length === 0) return { result: { x: null, y: null, keyframes: 0 }, basis: 'none', subject: null };
  const result = reframeKeyframes(smoothPath(path), clip, source, output, scale);
  return { result, basis, subject };
}
