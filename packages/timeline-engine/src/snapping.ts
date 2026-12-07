import type { MarkerKind, Timeline } from '@reelai/shared-types';
import { clipEnd } from './query';

export interface SnapOptions {
  playhead?: number | null;
  /** Clip being dragged: its own edges are not targets. */
  excludeClipId?: string | null;
  /** Marker kinds to snap to. Beats make edits land on the music. */
  markerKinds?: readonly MarkerKind[];
}

/** Times worth snapping to: 0, clip edges, the playhead and markers. Sorted, without duplicates. */
export function snapPoints(tl: Timeline, options: SnapOptions = {}): number[] {
  const points = new Set<number>([0]);
  for (const track of tl.tracks) {
    for (const c of track.clips) {
      if (c.id === options.excludeClipId) continue;
      points.add(c.start);
      points.add(clipEnd(c));
    }
  }
  if (options.playhead != null) points.add(options.playhead);
  const kinds = new Set(options.markerKinds ?? ['strong-beat', 'beat', 'bass-drop', 'section', 'user']);
  for (const m of tl.markers) if (kinds.has(m.kind)) points.add(m.time);
  return [...points].sort((a, b) => a - b);
}

function nearest(points: readonly number[], t: number): number | null {
  if (points.length === 0) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid]! <= t) lo = mid;
    else hi = mid;
  }
  return Math.abs(points[lo]! - t) <= Math.abs(points[hi]! - t) ? points[lo]! : points[hi]!;
}

/** Snaps a time to the nearest point within `threshold` seconds. */
export function snapTime(t: number, points: readonly number[], threshold: number): { time: number; target: number | null } {
  const p = nearest(points, t);
  return p !== null && Math.abs(p - t) <= threshold ? { time: p, target: p } : { time: t, target: null };
}

/** Snaps a dragged clip by whichever edge is closer to a point. */
export function snapClipStart(start: number, duration: number, points: readonly number[], threshold: number): { start: number; target: number | null } {
  const a = snapTime(start, points, threshold);
  const b = snapTime(start + duration, points, threshold);
  const da = a.target === null ? Infinity : Math.abs(a.time - start);
  const db = b.target === null ? Infinity : Math.abs(b.time - (start + duration));
  if (da === Infinity && db === Infinity) return { start, target: null };
  return da <= db ? { start: a.time, target: a.target } : { start: b.time - duration, target: b.target };
}
