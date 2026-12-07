import type { MediaId, PlannerInput } from '@reelai/shared-types';
import { describeWindow, featuresOver, isExcluded, scenesOf, scoreWindow, sourceLabel } from './scoring';
import { STYLE_PROFILES } from './styles';

export interface Moment {
  mediaId: MediaId;
  start: number;
  end: number;
  score: number;
  reason: string;
}

/**
 * The best stretches of footage for the current style, independent of the
 * music: one candidate per segment, at most one per scene, best first.
 */
export function findBestMoments(input: PlannerInput, limit = 8): Moment[] {
  const profile = STYLE_PROFILES[input.settings.editingStyle];
  const moments: (Moment & { scene: string })[] = [];
  for (const { asset, analysis } of input.videos) {
    for (const scene of scenesOf(asset, analysis)) {
      for (const seg of scene.segments) {
        if (isExcluded(asset.id, seg.start, seg.end, input.excludedSegments)) continue;
        const f = featuresOver(scene.segments, seg.start, seg.end);
        moments.push({
          mediaId: asset.id,
          start: seg.start,
          end: seg.end,
          score: Math.round(scoreWindow(f, profile, 0.5, input.preferences.qualityBias) * 100) / 100,
          reason: `${describeWindow(f, profile)}: ${sourceLabel(asset, seg.start, seg.end)}`,
          scene: `${asset.id}#${scene.index}`,
        });
      }
    }
  }
  moments.sort((a, b) => b.score - a.score || a.start - b.start);
  const seen = new Set<string>();
  const out: Moment[] = [];
  for (const { scene, ...m } of moments) {
    if (seen.has(scene)) continue;
    seen.add(scene);
    out.push(m);
    if (out.length === limit) break;
  }
  return out;
}
