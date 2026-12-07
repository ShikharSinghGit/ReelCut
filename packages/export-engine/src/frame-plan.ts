import { describeFrame, frameSources, type FrameContext } from '@reelai/render-engine';
import type { MediaId, Timeline } from '@reelai/shared-types';
import { timelineDuration } from '@reelai/timeline-engine';

/** Number of output frames: frame i shows time i / fps, and the last frame starts before the end. */
export function frameCount(durationSec: number, fps: number): number {
  return Math.max(1, Math.round(durationSec * fps));
}

export interface SourcePlan {
  key: string;
  mediaId: MediaId;
  trackId: string;
  /** Source times this clip is sampled at, in output frame order. */
  timestamps: number[];
  /** First and last output frame that uses it. */
  firstFrame: number;
  lastFrame: number;
}

/**
 * Every source frame the export will request, per clip, in order. A decoder
 * fed these lists in advance can decode each clip once, sequentially, instead
 * of seeking for every output frame.
 */
export function planSources(timeline: Timeline, fps: number, ctx: FrameContext): { frames: number; durationSec: number; sources: Map<string, SourcePlan> } {
  const durationSec = timelineDuration(timeline);
  const frames = frameCount(durationSec, fps);
  const sources = new Map<string, SourcePlan>();
  for (let i = 0; i < frames; i++) {
    for (const s of frameSources(describeFrame(timeline, i / fps, ctx))) {
      let plan = sources.get(s.key);
      if (!plan) {
        plan = { key: s.key, mediaId: s.mediaId, trackId: s.trackId, timestamps: [], firstFrame: i, lastFrame: i };
        sources.set(s.key, plan);
      }
      plan.timestamps.push(s.sourceTime);
      plan.lastFrame = i;
    }
  }
  return { frames, durationSec, sources };
}
