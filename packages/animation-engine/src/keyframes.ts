import type { AnimatableNumber, Easing, Keyframe } from '@reelai/shared-types';
import { ease } from './easing';

/** Keyframes closer together than this are the same keyframe. */
export const KEYFRAME_EPSILON = 1e-3;

const DEFAULT_EASING: Easing = { type: 'ease-in-out' };

export function isAnimated(n: AnimatableNumber): boolean {
  return n.keyframes.length > 0;
}

/**
 * Value at a clip-relative time. Before the first keyframe the first value
 * holds, after the last the last value holds, and between two keyframes the
 * left keyframe's easing shapes the change.
 */
export function valueAt(n: AnimatableNumber, time: number): number {
  const kf = n.keyframes;
  if (kf.length === 0) return n.value;
  if (time <= kf[0]!.time) return kf[0]!.value;
  const last = kf[kf.length - 1]!;
  if (time >= last.time) return last.value;
  let lo = 0;
  let hi = kf.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (kf[mid]!.time <= time) lo = mid;
    else hi = mid;
  }
  const a = kf[lo]!;
  const b = kf[hi]!;
  const p = (time - a.time) / (b.time - a.time);
  return a.value + (b.value - a.value) * ease(a.easing, p);
}

export function keyframeAt(n: AnimatableNumber, time: number): Keyframe | null {
  return n.keyframes.find((k) => Math.abs(k.time - time) < KEYFRAME_EPSILON) ?? null;
}

/** Adds a keyframe, or updates the one already at this time. Keyframes stay sorted. */
export function setKeyframe(n: AnimatableNumber, time: number, value: number, easing?: Easing): AnimatableNumber {
  const existing = keyframeAt(n, time);
  const keyframes = existing
    ? n.keyframes.map((k) => (k === existing ? { ...k, value, easing: easing ?? k.easing } : k))
    : [...n.keyframes, { time: Math.max(0, time), value, easing: easing ?? DEFAULT_EASING }].sort((a, b) => a.time - b.time);
  return { value: keyframes[0]!.value, keyframes };
}

/** Removes the keyframe at this time. With none left, the property keeps the value it had there. */
export function removeKeyframe(n: AnimatableNumber, time: number): AnimatableNumber {
  const existing = keyframeAt(n, time);
  if (!existing) return n;
  const keyframes = n.keyframes.filter((k) => k !== existing);
  return { value: keyframes.length ? keyframes[0]!.value : existing.value, keyframes };
}

/**
 * Sets the property at a time: updates or adds a keyframe if it is animated,
 * otherwise changes the constant value.
 */
export function setValueAt(n: AnimatableNumber, time: number, value: number): AnimatableNumber {
  return isAnimated(n) ? setKeyframe(n, time, value) : { value, keyframes: [] };
}

/** Adds a keyframe holding the current value, or removes the keyframe at this time. */
export function toggleKeyframe(n: AnimatableNumber, time: number): AnimatableNumber {
  return keyframeAt(n, time) ? removeKeyframe(n, time) : setKeyframe(n, time, valueAt(n, time));
}

/**
 * The part of an animation between two clip-relative times, re-based to start
 * at 0. Boundary keyframes are inserted where the cut falls between keyframes,
 * so the visible motion is unchanged. Used when a clip is split or trimmed.
 */
export function sliceKeyframes(n: AnimatableNumber, from: number, to: number): AnimatableNumber {
  if (!isAnimated(n)) return n;
  const inside = n.keyframes.filter((k) => k.time > from + KEYFRAME_EPSILON && k.time < to - KEYFRAME_EPSILON);
  const before = [...n.keyframes].reverse().find((k) => k.time <= from + KEYFRAME_EPSILON);
  const startKey: Keyframe = { time: 0, value: valueAt(n, from), easing: before?.easing ?? DEFAULT_EASING };
  const keyframes: Keyframe[] = [startKey, ...inside.map((k) => ({ ...k, time: k.time - from }))];
  const last = n.keyframes[n.keyframes.length - 1]!;
  if (last.time >= to - KEYFRAME_EPSILON) keyframes.push({ time: to - from, value: valueAt(n, to), easing: DEFAULT_EASING });
  // Collapse an animation that is flat over the slice.
  if (keyframes.every((k) => Math.abs(k.value - keyframes[0]!.value) < 1e-9)) return { value: keyframes[0]!.value, keyframes: [] };
  return { value: keyframes[0]!.value, keyframes };
}

/** Rescales keyframe times, for example when a clip's speed changes. */
export function scaleKeyframes(n: AnimatableNumber, factor: number): AnimatableNumber {
  if (!isAnimated(n) || factor === 1) return n;
  return { ...n, keyframes: n.keyframes.map((k) => ({ ...k, time: k.time * factor })) };
}
