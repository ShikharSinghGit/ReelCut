import { formatPrecise, type MediaAsset, type SourceRange, type VideoAnalysis, type VideoSegment } from '@reelai/shared-types';
import type { StyleProfile } from './styles';

/** Features of a source window, averaged over the segments it overlaps. All 0 to 1. */
export interface WindowFeatures {
  sharpness: number;
  stability: number;
  motion: number;
  brightness: number;
  subjectCentrality: number | null;
}

export interface Scene {
  mediaId: MediaAsset['id'];
  index: number;
  start: number;
  end: number;
  segments: VideoSegment[];
}

export interface MediaEntry {
  asset: MediaAsset;
  analysis: VideoAnalysis;
  scenes: Scene[];
  fps: number | null;
}

/** Splits a clip into scenes, each holding the segments inside it. */
export function scenesOf(asset: MediaAsset, analysis: VideoAnalysis): Scene[] {
  const bounds = [0, ...analysis.scenes.map((s) => s.time), analysis.durationSec];
  return bounds.slice(0, -1).map((start, index) => {
    const end = bounds[index + 1]!;
    return { mediaId: asset.id, index, start, end, segments: analysis.segments.filter((s) => s.end > start + 1e-3 && s.start < end - 1e-3) };
  });
}

export function featuresOver(segments: VideoSegment[], from: number, to: number): WindowFeatures {
  let total = 0;
  const acc = { sharpness: 0, stability: 0, motion: 0, brightness: 0 };
  let subjectSum = 0;
  let subjectWeight = 0;
  for (const s of segments) {
    const w = Math.min(to, s.end) - Math.max(from, s.start);
    if (w <= 0) continue;
    total += w;
    acc.sharpness += s.sharpness * w;
    acc.stability += (1 - s.cameraMotion) * w;
    acc.motion += s.motion * w;
    acc.brightness += s.brightness * w;
    if (s.subject) {
      const dist = Math.hypot(s.subject.x - 0.5, s.subject.y - 0.5) / Math.SQRT1_2;
      subjectSum += (1 - dist) * w;
      subjectWeight += w;
    }
  }
  if (!total) return { sharpness: 0, stability: 0, motion: 0, brightness: 0, subjectCentrality: null };
  return {
    sharpness: acc.sharpness / total,
    stability: acc.stability / total,
    motion: acc.motion / total,
    brightness: acc.brightness / total,
    subjectCentrality: subjectWeight ? subjectSum / subjectWeight : null,
  };
}

/** 1 when brightness is in the comfortable 0.3–0.7 range, falling to 0 at very dark or very bright. */
export function exposureScore(brightness: number): number {
  return 1 - Math.min(0.3, Math.max(0, Math.abs(brightness - 0.5) - 0.2)) / 0.3;
}

/**
 * Style score for a source window, 0 to 1. Motion is scored by closeness to the
 * style's target, never "more is better". Hard gates halve the score of
 * blurry, near-black or blown-out footage, so motion alone cannot win.
 */
export function scoreWindow(f: WindowFeatures, profile: StyleProfile, slotEnergy: number, qualityBias: number): number {
  const w = profile.weights;
  const motionFit = 1 - Math.abs(f.motion - profile.motionTarget) / Math.max(profile.motionTarget, 1 - profile.motionTarget);
  const terms: [number, number][] = [
    [w.sharpness * qualityBias, f.sharpness],
    [w.stability, f.stability],
    [w.motion, motionFit],
    [w.exposure * qualityBias, exposureScore(f.brightness)],
    [w.subject, f.subjectCentrality ?? 0.5],
  ];
  const weightSum = terms.reduce((a, [wt]) => a + wt, 0);
  let score = terms.reduce((a, [wt, v]) => a + wt * v, 0) / weightSum;
  if (f.sharpness < 0.25) score *= 0.5;
  if (f.brightness < 0.08 || f.brightness > 0.95) score *= 0.5;
  // Energetic music favours movement, calm music favours stillness, whatever the style.
  score += 0.3 * (slotEnergy - 0.5) * (f.motion - 0.3);
  return Math.min(1, Math.max(0, score));
}

/** Plain-language description of what makes a window good, e.g. "sharp, steady, well-exposed". */
export function describeWindow(f: WindowFeatures, profile: StyleProfile): string {
  const traits: string[] = [];
  if (f.sharpness >= 0.75) traits.push('sharp');
  else if (f.sharpness < 0.35) traits.push('soft');
  if (f.stability >= 0.85) traits.push('steady');
  else if (f.stability < 0.5) traits.push('moving camera');
  if (f.motion >= 0.4) traits.push('lots of action');
  else if (f.motion <= 0.1 && profile.motionTarget <= 0.25) traits.push('calm');
  if (exposureScore(f.brightness) >= 0.95) traits.push('well-exposed');
  else if (f.brightness < 0.2) traits.push('dark');
  if (f.subjectCentrality !== null && f.subjectCentrality > 0.7 && profile.weights.subject >= 0.15) traits.push('centred subject');
  return traits.length ? traits.join(', ') : 'balanced';
}

export function overlaps(a: { start: number; end: number }, b: { start: number; end: number }, tolerance = 0.05): boolean {
  return Math.min(a.end, b.end) - Math.max(a.start, b.start) > tolerance;
}

export function isExcluded(mediaId: MediaAsset['id'], start: number, end: number, excluded: SourceRange[]): boolean {
  return excluded.some((r) => r.mediaId === mediaId && overlaps(r, { start, end }));
}

export function sourceLabel(asset: MediaAsset, start: number, end: number): string {
  return `${asset.name} ${formatPrecise(start)}–${formatPrecise(end)}`;
}
