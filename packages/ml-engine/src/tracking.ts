import type { AnimatableNumber, Keyframe, MediaClip } from '@reelai/shared-types';

/** A detected object, with its box as fractions of the frame (0 to 1). */
export interface Detection {
  label: string;
  score: number;
  box: { xmin: number; ymin: number; xmax: number; ymax: number };
}

export interface FrameDetections {
  /** Source time in seconds. */
  time: number;
  detections: Detection[];
}

/** Where the subject is at a source time, as fractions of the frame. */
export interface PathPoint {
  time: number;
  cx: number;
  cy: number;
}

/** People matter most in reels, then animals, then vehicles, then anything else. */
const CLASS_WEIGHT: Record<string, number> = { person: 1 };
for (const a of ['dog', 'cat', 'horse', 'bird', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']) CLASS_WEIGHT[a] = 0.8;
for (const v of ['car', 'bicycle', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat', 'skateboard', 'surfboard']) CLASS_WEIGHT[v] = 0.6;
const weightOf = (label: string) => CLASS_WEIGHT[label] ?? 0.3;

const centre = (d: Detection) => ({ x: (d.box.xmin + d.box.xmax) / 2, y: (d.box.ymin + d.box.ymax) / 2 });
const area = (d: Detection) => Math.max(0, d.box.xmax - d.box.xmin) * Math.max(0, d.box.ymax - d.box.ymin);

function iou(a: Detection, b: Detection): number {
  const x1 = Math.max(a.box.xmin, b.box.xmin);
  const y1 = Math.max(a.box.ymin, b.box.ymin);
  const x2 = Math.min(a.box.xmax, b.box.xmax);
  const y2 = Math.min(a.box.ymax, b.box.ymax);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = area(a) + area(b) - inter;
  return union > 0 ? inter / union : 0;
}

interface Track {
  label: string;
  points: { frame: number; d: Detection }[];
  score: number;
}

/**
 * Follows the main subject through sampled frames. Detections are linked
 * frame to frame by overlap (or a nearby centre), allowing a few missed
 * frames. The track with the most weight wins: class (people first),
 * confidence, size and closeness to the centre, summed over its frames.
 * Frames where the subject was not found are interpolated.
 * Returns null when nothing was detected.
 */
export function trackSubject(frames: readonly FrameDetections[], minScore = 0.5, maxGap = 3): PathPoint[] | null {
  const tracks: Track[] = [];
  frames.forEach((f, fi) => {
    const dets = f.detections.filter((d) => d.score >= minScore && area(d) > 0.002);
    const used = new Set<Track>();
    for (const d of [...dets].sort((a, b) => b.score - a.score)) {
      let best: Track | null = null;
      let bestScore = 0;
      for (const t of tracks) {
        const last = t.points.at(-1)!;
        if (used.has(t) || t.label !== d.label || fi - last.frame > maxGap) continue;
        const c1 = centre(last.d);
        const c2 = centre(d);
        const near = 1 - Math.min(1, Math.hypot(c1.x - c2.x, c1.y - c2.y) / 0.2);
        const s = Math.max(iou(last.d, d), near * 0.5);
        if (s > 0.15 && s > bestScore) {
          best = t;
          bestScore = s;
        }
      }
      const track = best ?? { label: d.label, points: [], score: 0 };
      if (!best) tracks.push(track);
      track.points.push({ frame: fi, d });
      const c = centre(d);
      const centrality = 1 - Math.min(1, Math.hypot(c.x - 0.5, c.y - 0.5) / 0.7) * 0.5;
      track.score += d.score * weightOf(d.label) * Math.sqrt(area(d)) * centrality;
      used.add(track);
    }
  });
  const main = tracks.sort((a, b) => b.score - a.score)[0];
  if (!main) return null;
  const known = new Map(main.points.map((p) => [p.frame, centre(p.d)]));
  const frameIdx = [...known.keys()];
  return frames.map((f, i) => {
    const exact = known.get(i);
    if (exact) return { time: f.time, cx: exact.x, cy: exact.y };
    const before = frameIdx.filter((k) => k < i).at(-1);
    const after = frameIdx.find((k) => k > i);
    if (before === undefined) return { time: f.time, cx: known.get(after!)!.x, cy: known.get(after!)!.y };
    if (after === undefined) return { time: f.time, cx: known.get(before)!.x, cy: known.get(before)!.y };
    const p = (f.time - frames[before]!.time) / (frames[after]!.time - frames[before]!.time);
    const a = known.get(before)!;
    const b = known.get(after)!;
    return { time: f.time, cx: a.x + (b.x - a.x) * p, cy: a.y + (b.y - a.y) * p };
  });
}

/**
 * Smooths a subject path like a calm camera operator: small movements inside
 * a dead zone are ignored, and the frame eases towards the subject with a
 * time constant instead of jumping.
 */
export function smoothPath(path: readonly PathPoint[], deadZone = 0.05, timeConstant = 0.45): PathPoint[] {
  if (path.length === 0) return [];
  const out: PathPoint[] = [{ ...path[0]! }];
  let targetX = path[0]!.cx;
  let targetY = path[0]!.cy;
  for (let i = 1; i < path.length; i++) {
    const p = path[i]!;
    const prev = out[i - 1]!;
    if (Math.abs(p.cx - targetX) > deadZone) targetX = p.cx;
    if (Math.abs(p.cy - targetY) > deadZone) targetY = p.cy;
    const k = 1 - Math.exp(-(p.time - path[i - 1]!.time) / timeConstant);
    out.push({ time: p.time, cx: prev.cx + (targetX - prev.cx) * k, cy: prev.cy + (targetY - prev.cy) * k });
  }
  return out;
}

export interface ReframeResult {
  /** Offsets for the clip's transform, in output pixels. Null on an axis with no room to move. */
  x: AnimatableNumber | null;
  y: AnimatableNumber | null;
  keyframes: number;
}

/**
 * Keyframes that keep the subject in frame. The renderer cover-fits the
 * source, so when the output is narrower (or shorter) than the source some of
 * it is cropped; the offset slides the visible window over the subject, never
 * past the source's edges. Keyframes are dropped where the motion between
 * neighbours is nearly linear.
 */
export function reframeKeyframes(
  path: readonly PathPoint[],
  clip: Pick<MediaClip, 'sourceStart' | 'sourceEnd' | 'speed' | 'duration'>,
  source: { width: number; height: number },
  output: { width: number; height: number },
  scale = 1,
): ReframeResult {
  const cover = Math.max(output.width / source.width, output.height / source.height) * scale;
  const shownW = source.width * cover;
  const shownH = source.height * cover;
  const fw = output.width / shownW;
  const fh = output.height / shownH;
  const inClip = path.filter((p) => p.time >= clip.sourceStart - 0.01 && p.time <= clip.sourceEnd + 0.01);
  const axis = (frac: number, get: (p: PathPoint) => number, size: number): AnimatableNumber | null => {
    if (frac >= 0.999 || inClip.length === 0) return null;
    const pts: Keyframe[] = inClip.map((p) => {
      const c = Math.min(1 - frac / 2, Math.max(frac / 2, get(p)));
      return { time: Math.max(0, Math.min(clip.duration, (p.time - clip.sourceStart) / clip.speed)), value: Math.round((0.5 - c) * size), easing: { type: 'linear' } };
    });
    const kept: Keyframe[] = [pts[0]!];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = kept.at(-1)!;
      const b = pts[i + 1]!;
      const p = pts[i]!;
      const expected = a.value + ((b.value - a.value) * (p.time - a.time)) / Math.max(1e-6, b.time - a.time);
      if (Math.abs(expected - p.value) > size * 0.01) kept.push(p);
    }
    if (pts.length > 1) kept.push(pts.at(-1)!);
    const unique = kept.filter((k, i) => i === 0 || k.time - kept[i - 1]!.time > 1e-3);
    if (unique.every((k) => k.value === unique[0]!.value)) return { value: unique[0]!.value, keyframes: [] };
    return { value: unique[0]!.value, keyframes: unique.map((k) => ({ ...k, easing: { type: 'ease-in-out' as const } })) };
  };
  const x = axis(fw, (p) => p.cx, shownW);
  const y = axis(fh, (p) => p.cy, shownH);
  return { x, y, keyframes: (x?.keyframes.length ?? 0) + (y?.keyframes.length ?? 0) };
}
