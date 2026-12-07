import { scaleKeyframes, setValueAt, sliceKeyframes, toggleKeyframe, valueAt } from '@reelai/animation-engine';
import { ADJUST_EFFECT_ID, effectDefinition, FILTER_EFFECT_ID, TEXT_PRESETS, textPresetStyle, transitionDefinition, type GradeParams, type ReelTemplate } from '@reelai/effects-library';
import {
  AppError,
  constant,
  identityTransform,
  type AdjustmentClip,
  type AnimatableNumber,
  type BlendMode,
  type Clip,
  type ClipId,
  type EffectInstance,
  type EffectInstanceId,
  type EffectParamValue,
  type MediaClip,
  type MediaId,
  type TextClip,
  type StickerClip,
  type TextStyle,
  type Timeline,
  type TransitionInstance,
  type Track,
  type TrackId,
  type TrackKind,
  type Transform,
} from '@reelai/shared-types';
import { acceptsClip, adjacentPrevious, clipEnd, findClip, MIN_CLIP_SEC, round3, TIME_EPSILON, timelineDuration, trackEnd } from './query';

/**
 * Timeline edits. Every function is pure: it returns a new timeline and leaves
 * the input untouched, sharing unchanged tracks and clips, so the undo history
 * can keep every state cheaply. Invalid edits throw AppError('invalid-edit')
 * with a message for the user. Drag-style edits (trim, move) clamp to the
 * nearest valid value instead of throwing.
 */

export interface MediaInfo {
  kind: 'video' | 'audio';
  durationSec: number;
}

export interface EditContext {
  /** Kind and length of a media item, or null if it is not in the project. */
  media(id: MediaId): MediaInfo | null;
  /** New ids for clips, tracks and effects. Defaults to random UUIDs. */
  newId?: () => string;
}

const fail = (message: string): never => {
  throw new AppError('invalid-edit', message);
};

const id = (ctx: EditContext) => (ctx.newId ?? (() => globalThis.crypto.randomUUID()))();

// ─── internal helpers ───────────────────────────────────────────────────────

function sortClips(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.start - b.start);
}

/** Packs a magnetic track's clips from 0 in their current order. */
function pack(clips: Clip[]): Clip[] {
  let t = 0;
  return clips.map((c) => {
    const start = round3(t);
    t += c.duration;
    return Math.abs(c.start - start) < 1e-9 ? c : { ...c, start };
  });
}

/**
 * Keeps a track consistent after an edit: packs magnetic tracks, sorts free
 * ones, and drops or shortens transitions that no longer have a clip directly
 * before them or that would be longer than half of either clip.
 */
function finalizeTrack(track: Track, clips: Clip[]): Track {
  const ordered = track.magnetic ? pack(clips) : sortClips(clips);
  const fixed = ordered.map((c, i) => {
    if (!c.transitionIn) return c;
    const prev = i > 0 ? ordered[i - 1]! : null;
    if (!prev || Math.abs(clipEnd(prev) - c.start) > TIME_EPSILON) return { ...c, transitionIn: null };
    const max = maxTransitionSec(c);
    if (c.transitionIn.durationSec <= max) return c;
    const hold = holdOf(c.transitionIn);
    const params = hold > max * 0.8 ? { ...c.transitionIn.params, holdSec: round3(max * 0.8) } : c.transitionIn.params;
    return { ...c, transitionIn: { ...c.transitionIn, durationSec: max, params } };
  });
  return { ...track, clips: fixed };
}

function replaceTrack(tl: Timeline, track: Track): Timeline {
  return { ...tl, tracks: tl.tracks.map((t) => (t.id === track.id ? track : t)) };
}

function locate(tl: Timeline, clipId: string) {
  const loc = findClip(tl, clipId);
  if (!loc) return fail('That clip is no longer on the timeline.');
  return loc;
}

function assertUnlocked(track: Track) {
  if (track.locked) fail(`Track "${track.name}" is locked. Unlock it to edit.`);
}

function updateClipIn(tl: Timeline, clipId: string, change: (clip: Clip) => Clip): Timeline {
  const { track, clip, index } = locate(tl, clipId);
  assertUnlocked(track);
  const next = change(clip);
  if (next === clip) return tl;
  const clips = track.clips.slice();
  clips[index] = next;
  return replaceTrack(tl, finalizeTrack(track, clips));
}

/**
 * Nearest start to `desired` where a clip of this length fits between the
 * other clips of a free track.
 */
export function nearestFreeStart(others: readonly Clip[], duration: number, desired: number): number {
  const sorted = sortClips([...others]);
  let best = Number.POSITIVE_INFINITY;
  let bestStart = Math.max(0, desired);
  let gapStart = 0;
  const consider = (from: number, to: number) => {
    if (to - from < duration - 1e-9) return;
    const s = Math.min(Math.max(desired, from), to - duration);
    if (Math.abs(s - desired) < best) {
      best = Math.abs(s - desired);
      bestStart = s;
    }
  };
  for (const c of sorted) {
    consider(gapStart, c.start);
    gapStart = Math.max(gapStart, clipEnd(c));
  }
  consider(gapStart, Number.POSITIVE_INFINITY);
  return round3(bestStart);
}

/** Index a clip takes in a magnetic track when dropped at time `at`. */
function magneticIndex(others: readonly Clip[], at: number): number {
  return others.filter((c) => c.start + c.duration / 2 < at).length;
}

const shiftRange = (e: EffectInstance, delta: number, duration: number): EffectInstance | null => {
  if (!e.range) return e;
  const start = Math.max(0, e.range.start + delta);
  const end = Math.min(duration, e.range.end + delta);
  return end - start < 0.02 ? null : { ...e, range: { start: round3(start), end: round3(end) } };
};

function sliceTransform(t: Transform, from: number, to: number): Transform {
  return {
    ...t,
    x: sliceKeyframes(t.x, from, to),
    y: sliceKeyframes(t.y, from, to),
    scale: sliceKeyframes(t.scale, from, to),
    rotation: sliceKeyframes(t.rotation, from, to),
    opacity: sliceKeyframes(t.opacity, from, to),
  };
}

function scaleTransform(t: Transform, factor: number): Transform {
  return {
    ...t,
    x: scaleKeyframes(t.x, factor),
    y: scaleKeyframes(t.y, factor),
    scale: scaleKeyframes(t.scale, factor),
    rotation: scaleKeyframes(t.rotation, factor),
    opacity: scaleKeyframes(t.opacity, factor),
  };
}

/** Re-bases a clip's clip-relative data (keyframes, effect ranges) to a new window [from, to] of the old clip. */
function rebase<C extends Clip>(clip: C, from: number, to: number): C {
  const duration = to - from;
  const effects = clip.effects
    .map((e) => shiftRange({ ...e, intensity: sliceKeyframes(e.intensity, from, to) }, -from, duration))
    .filter((e): e is EffectInstance => e !== null);
  const out = { ...clip, transform: sliceTransform(clip.transform, from, to), effects };
  if (out.kind === 'media') out.volume = sliceKeyframes(out.volume, from, to);
  return out;
}

const mediaKindOf = (ctx: EditContext, clip: Clip) => (clip.kind === 'media' ? (ctx.media(clip.mediaId)?.kind ?? null) : null);

// ─── tracks ─────────────────────────────────────────────────────────────────

const TRACK_PREFIX: Record<TrackKind, string> = { video: 'V', overlay: 'V', audio: 'A', text: 'T', effect: 'FX' };

export function createTrack(tl: Timeline, kind: TrackKind, ctx: EditContext, options: { name?: string; magnetic?: boolean } = {}): { timeline: Timeline; trackId: TrackId } {
  const trackId = `track-${id(ctx)}` as TrackId;
  const sameKind = tl.tracks.filter((t) => TRACK_PREFIX[t.kind] === TRACK_PREFIX[kind]).length;
  const track: Track = {
    id: trackId,
    kind,
    name: options.name ?? `${TRACK_PREFIX[kind]}${sameKind + 1}`,
    hidden: false,
    locked: false,
    muted: false,
    magnetic: options.magnetic ?? false,
    clips: [],
  };
  // Effect tracks go on top so adjustments apply to everything. Other tracks go below them.
  const firstEffect = tl.tracks.findIndex((t) => t.kind === 'effect');
  const at = kind === 'effect' || firstEffect < 0 ? tl.tracks.length : firstEffect;
  const tracks = [...tl.tracks.slice(0, at), track, ...tl.tracks.slice(at)];
  return { timeline: { ...tl, tracks }, trackId };
}

export function removeTrack(tl: Timeline, trackId: string): Timeline {
  const track = tl.tracks.find((t) => t.id === trackId);
  if (!track) return tl;
  assertUnlocked(track);
  return { ...tl, tracks: tl.tracks.filter((t) => t !== track) };
}

export function updateTrack(tl: Timeline, trackId: string, patch: Partial<Pick<Track, 'name' | 'hidden' | 'locked' | 'muted'>>): Timeline {
  const track = tl.tracks.find((t) => t.id === trackId);
  if (!track) return fail('That track no longer exists.');
  const name = patch.name !== undefined ? patch.name.trim().slice(0, 40) || track.name : track.name;
  return replaceTrack(tl, { ...track, ...patch, name });
}

// ─── creating clips ─────────────────────────────────────────────────────────

export function createMediaClip(mediaId: MediaId, info: MediaInfo, ctx: EditContext, options: { start?: number; sourceStart?: number; duration?: number; muted?: boolean } = {}): MediaClip {
  const sourceStart = Math.min(Math.max(0, options.sourceStart ?? 0), Math.max(0, info.durationSec - MIN_CLIP_SEC));
  const duration = Math.max(MIN_CLIP_SEC, Math.min(options.duration ?? info.durationSec, info.durationSec - sourceStart));
  return {
    id: id(ctx) as ClipId,
    kind: 'media',
    mediaId,
    start: round3(options.start ?? 0),
    duration: round3(duration),
    sourceStart: round3(sourceStart),
    sourceEnd: round3(sourceStart + duration),
    speed: 1,
    reversed: false,
    volume: constant(1),
    muted: options.muted ?? false,
    transform: identityTransform(),
    blendMode: 'normal',
    effects: [],
    transitionIn: null,
    aiDecisionId: null,
  };
}

export function createAdjustmentClip(start: number, duration: number, ctx: EditContext): AdjustmentClip {
  return {
    id: id(ctx) as ClipId,
    kind: 'adjustment',
    start: round3(Math.max(0, start)),
    duration: round3(Math.max(MIN_CLIP_SEC, duration)),
    transform: identityTransform(),
    blendMode: 'normal',
    effects: [],
    transitionIn: null,
    aiDecisionId: null,
  };
}

/**
 * Puts a clip on a track at a time. On a magnetic track it is inserted at the
 * nearest clip boundary and the track repacks. On a free track it takes the
 * nearest gap it fits in.
 */
export function insertClip(tl: Timeline, trackId: string, clip: Clip, at: number, ctx: EditContext): Timeline {
  const track = tl.tracks.find((t) => t.id === trackId);
  if (!track) return fail('That track no longer exists.');
  assertUnlocked(track);
  if (!acceptsClip(track.kind, clip, mediaKindOf(ctx, clip))) {
    const kind = clip.kind === 'media' ? (mediaKindOf(ctx, clip) ?? 'media') : clip.kind;
    fail(`${/^[aeiou]/.test(kind) ? 'An' : 'A'} ${kind} clip cannot go on ${track.kind} track "${track.name}".`);
  }
  if (track.magnetic) {
    const index = magneticIndex(track.clips, at + 1e-6);
    const clips = [...track.clips.slice(0, index), clip, ...track.clips.slice(index)];
    return replaceTrack(tl, finalizeTrack(track, clips));
  }
  const start = nearestFreeStart(track.clips, clip.duration, at);
  return replaceTrack(tl, finalizeTrack(track, [...track.clips, { ...clip, start }]));
}

export function appendClip(tl: Timeline, trackId: string, clip: Clip, ctx: EditContext): Timeline {
  const track = tl.tracks.find((t) => t.id === trackId);
  if (!track) return fail('That track no longer exists.');
  return insertClip(tl, trackId, clip, trackEnd(track) + 1e-6, ctx);
}

// ─── moving, trimming, splitting ────────────────────────────────────────────

/**
 * Moves a clip to a track and time. On a magnetic track this reorders: the
 * clip goes before the first clip whose middle is past its drop point. On a free track it snaps into the nearest
 * gap that fits it.
 */
export function moveClip(tl: Timeline, clipId: string, targetTrackId: string, desiredStart: number, ctx: EditContext): Timeline {
  const from = locate(tl, clipId);
  assertUnlocked(from.track);
  const target = tl.tracks.find((t) => t.id === targetTrackId);
  if (!target) return fail('That track no longer exists.');
  assertUnlocked(target);
  const { clip } = from;
  if (!acceptsClip(target.kind, clip, mediaKindOf(ctx, clip))) fail(`That clip cannot go on ${target.kind} track "${target.name}".`);

  const sourceClips = from.track.clips.filter((c) => c !== clip);
  let next = target.id === from.track.id ? tl : replaceTrack(tl, finalizeTrack(from.track, sourceClips));
  const base = next.tracks.find((t) => t.id === target.id)!;
  const others = base.clips.filter((c) => c !== clip);
  let clips: Clip[];
  if (target.magnetic) {
    // The drop point is just inside the clip's leading edge, so dragging a long
    // clip to the front of the track puts it first.
    const index = magneticIndex(others, Math.max(0, desiredStart) + Math.min(clip.duration / 2, 0.5));
    clips = [...others.slice(0, index), clip, ...others.slice(index)];
  } else {
    clips = [...others, { ...clip, start: nearestFreeStart(others, clip.duration, Math.max(0, desiredStart)) }];
  }
  next = replaceTrack(next, finalizeTrack(base, clips));
  return next;
}

/** Moves a clip on a magnetic track to another position in its order. */
export function reorderClip(tl: Timeline, clipId: string, toIndex: number): Timeline {
  const { track, clip, index } = locate(tl, clipId);
  assertUnlocked(track);
  if (!track.magnetic) return fail('Only clips on the main track can be reordered. Move this clip instead.');
  const target = Math.min(track.clips.length - 1, Math.max(0, toIndex));
  if (target === index) return tl;
  const others = track.clips.filter((c) => c !== clip);
  return replaceTrack(tl, finalizeTrack(track, [...others.slice(0, target), clip, ...others.slice(target)]));
}

/** Limits for trimming one edge of a clip, in timeline seconds. */
export function trimBounds(tl: Timeline, clipId: string, edge: 'start' | 'end', ctx: EditContext): { min: number; max: number } {
  const { track, clip, index } = locate(tl, clipId);
  const end = clipEnd(clip);
  const media = clip.kind === 'media' ? ctx.media(clip.mediaId) : null;
  const sourceDuration = media?.durationSec ?? Number.POSITIVE_INFINITY;
  if (edge === 'start') {
    // On a magnetic track the clip keeps its slot, so its start may extend
    // "before" its slot: the track repacks and later clips move right.
    let min = clip.kind === 'media' ? clip.start - clip.sourceStart / clip.speed : track.magnetic ? Number.NEGATIVE_INFINITY : 0;
    if (!track.magnetic && index > 0) min = Math.max(min, clipEnd(track.clips[index - 1]!));
    return { min: track.magnetic ? min : Math.max(0, min), max: end - MIN_CLIP_SEC };
  }
  let max = clip.kind === 'media' ? clip.start + (sourceDuration - clip.sourceStart) / clip.speed : Number.POSITIVE_INFINITY;
  if (!track.magnetic && index < track.clips.length - 1) max = Math.min(max, track.clips[index + 1]!.start);
  return { min: clip.start + MIN_CLIP_SEC, max };
}

/**
 * Moves one edge of a clip to a timeline time, clamped to what the source and
 * neighbours allow. Trimming the start also moves the source in-point, so the
 * frames that stay keep their timeline position. On a magnetic track the clip
 * keeps its slot and the clips after it close up or make room.
 */
export function trimClip(tl: Timeline, clipId: string, edge: 'start' | 'end', time: number, ctx: EditContext): Timeline {
  const { min, max } = trimBounds(tl, clipId, edge, ctx);
  const t = round3(Math.min(max, Math.max(min, time)));
  return updateClipIn(tl, clipId, (clip) => {
    if (edge === 'end') {
      const duration = round3(t - clip.start);
      if (Math.abs(duration - clip.duration) < 1e-9) return clip;
      const effects = clip.effects.map((e) => shiftRange(e, 0, duration)).filter((e): e is EffectInstance => e !== null);
      const out = { ...clip, duration, effects };
      if (out.kind === 'media') out.sourceEnd = round3(out.sourceStart + duration * out.speed);
      return out;
    }
    const delta = t - clip.start;
    if (Math.abs(delta) < 1e-9) return clip;
    const out = rebase(clip, delta, clip.duration);
    out.start = t;
    out.duration = round3(clip.duration - delta);
    if (out.kind === 'media' && clip.kind === 'media') out.sourceStart = round3(Math.max(0, clip.sourceStart + delta * clip.speed));
    return out;
  });
}

/** Splits a clip in two at a timeline time. The second part gets a new id and no transition. */
export function splitClip(tl: Timeline, clipId: string, at: number, ctx: EditContext): { timeline: Timeline; rightId: ClipId } {
  const { track, clip, index } = locate(tl, clipId);
  assertUnlocked(track);
  const local = at - clip.start;
  if (local < MIN_CLIP_SEC - 1e-9 || local > clip.duration - MIN_CLIP_SEC + 1e-9) fail('Move the playhead inside the clip, at least 0.1 s from either end, to split it.');
  const rightId = id(ctx) as ClipId;
  const left = rebase(clip, 0, local);
  left.duration = round3(local);
  const right = rebase(clip, local, clip.duration);
  right.id = rightId;
  right.start = round3(at);
  right.duration = round3(clip.duration - local);
  right.transitionIn = null;
  right.aiDecisionId = null;
  right.effects = right.effects.map((e) => ({ ...e, id: `${e.id}-${rightId.slice(0, 8)}` as EffectInstanceId }));
  if (left.kind === 'media' && right.kind === 'media' && clip.kind === 'media') {
    left.sourceEnd = round3(clip.sourceStart + local * clip.speed);
    right.sourceStart = left.sourceEnd;
    right.sourceEnd = clip.sourceEnd;
  }
  const clips = [...track.clips.slice(0, index), left, right, ...track.clips.slice(index + 1)];
  return { timeline: replaceTrack(tl, finalizeTrack(track, clips)), rightId };
}

export function deleteClip(tl: Timeline, clipId: string): Timeline {
  const { track, clip } = locate(tl, clipId);
  assertUnlocked(track);
  return replaceTrack(tl, finalizeTrack(track, track.clips.filter((c) => c !== clip)));
}

/** Copies a clip, with new ids, right after the original (or into the nearest gap on a free track). */
export function duplicateClip(tl: Timeline, clipId: string, ctx: EditContext): { timeline: Timeline; clipId: ClipId } {
  const { track, clip, index } = locate(tl, clipId);
  assertUnlocked(track);
  const copyId = id(ctx) as ClipId;
  const copy: Clip = {
    ...clip,
    id: copyId,
    aiDecisionId: null,
    transitionIn: null,
    effects: clip.effects.map((e) => ({ ...e, id: `fx-${id(ctx)}` as EffectInstanceId })),
  };
  let clips: Clip[];
  if (track.magnetic) clips = [...track.clips.slice(0, index + 1), copy, ...track.clips.slice(index + 1)];
  else clips = [...track.clips, { ...copy, start: nearestFreeStart(track.clips, clip.duration, clipEnd(clip)) }];
  return { timeline: replaceTrack(tl, finalizeTrack(track, clips)), clipId: copyId };
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 4;

/**
 * Changes playback speed, keeping the same source footage, so the clip gets
 * shorter or longer. On a free track a clip that would run into the next one
 * keeps its length and uses less footage instead.
 */
export function setClipSpeed(tl: Timeline, clipId: string, speed: number): Timeline {
  const s = Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(speed * 100) / 100));
  const { track, index } = locate(tl, clipId);
  return updateClipIn(tl, clipId, (clip) => {
    if (clip.kind !== 'media') return fail('Only video and audio clips have a speed.');
    if (clip.speed === s) return clip;
    let duration = (clip.sourceEnd - clip.sourceStart) / s;
    const next = track.magnetic ? null : track.clips[index + 1];
    if (next) duration = Math.min(duration, next.start - clip.start);
    duration = round3(Math.max(MIN_CLIP_SEC, duration));
    const factor = duration / clip.duration;
    return {
      ...clip,
      speed: s,
      duration,
      sourceEnd: round3(clip.sourceStart + duration * s),
      transform: scaleTransform(clip.transform, factor),
      volume: scaleKeyframes(clip.volume, factor),
      effects: clip.effects.map((e) => ({
        ...e,
        intensity: scaleKeyframes(e.intensity, factor),
        range: e.range ? { start: round3(e.range.start * factor), end: round3(e.range.end * factor) } : null,
      })),
    };
  });
}

// ─── clip properties ────────────────────────────────────────────────────────

export type AnimatableProperty = 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume';

function getProp(clip: Clip, prop: AnimatableProperty): AnimatableNumber {
  if (prop === 'volume') return clip.kind === 'media' ? clip.volume : fail('Only media clips have a volume.');
  return clip.transform[prop];
}

function withProp(clip: Clip, prop: AnimatableProperty, value: AnimatableNumber): Clip {
  if (prop === 'volume') return clip.kind === 'media' ? { ...clip, volume: value } : clip;
  return { ...clip, transform: { ...clip.transform, [prop]: value } };
}

const PROP_LIMITS: Record<AnimatableProperty, [number, number]> = {
  x: [-4000, 4000],
  y: [-4000, 4000],
  scale: [0.1, 5],
  rotation: [-360, 360],
  opacity: [0, 1],
  volume: [0, 1],
};

/** Sets a property at a clip-relative time: updates the keyframe there if the property is animated, else the constant. */
export function setClipProperty(tl: Timeline, clipId: string, prop: AnimatableProperty, value: number, localTime = 0): Timeline {
  const [lo, hi] = PROP_LIMITS[prop];
  const v = Math.min(hi, Math.max(lo, value));
  return updateClipIn(tl, clipId, (clip) => withProp(clip, prop, setValueAt(getProp(clip, prop), localTime, v)));
}

/** Adds a keyframe holding the current value at a clip-relative time, or removes the one there. */
export function toggleClipKeyframe(tl: Timeline, clipId: string, prop: AnimatableProperty, localTime: number): Timeline {
  return updateClipIn(tl, clipId, (clip) => {
    const t = Math.min(clip.duration, Math.max(0, localTime));
    return withProp(clip, prop, toggleKeyframe(getProp(clip, prop), t));
  });
}

export function propertyValue(clip: Clip, prop: AnimatableProperty, localTime: number): number {
  return valueAt(getProp(clip, prop), localTime);
}

export function setClipFlags(tl: Timeline, clipId: string, patch: { muted?: boolean; blendMode?: BlendMode }): Timeline {
  return updateClipIn(tl, clipId, (clip) => {
    let out: Clip = clip;
    if (patch.blendMode !== undefined) out = { ...out, blendMode: patch.blendMode };
    if (patch.muted !== undefined && out.kind === 'media') out = { ...out, muted: patch.muted };
    return out;
  });
}

export function setCrop(tl: Timeline, clipId: string, crop: Transform['crop']): Timeline {
  const c = (v: number) => Math.min(0.45, Math.max(0, v));
  return updateClipIn(tl, clipId, (clip) => ({ ...clip, transform: { ...clip.transform, crop: { top: c(crop.top), right: c(crop.right), bottom: c(crop.bottom), left: c(crop.left) } } }));
}

/** Puts a property back to its default and clears its keyframes. */
export function resetClipProperty(tl: Timeline, clipId: string, prop: AnimatableProperty): Timeline {
  const defaults: Record<AnimatableProperty, number> = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, volume: 1 };
  return updateClipIn(tl, clipId, (clip) => withProp(clip, prop, constant(defaults[prop])));
}

// ─── effects, filters, transitions ──────────────────────────────────────────

export function addEffect(
  tl: Timeline,
  clipId: string,
  effectId: string,
  ctx: EditContext,
  options: { at?: number; intensity?: number; params?: Record<string, EffectParamValue> } = {},
): { timeline: Timeline; effectInstanceId: EffectInstanceId } {
  const def = effectDefinition(effectId);
  if (!def) return fail('That effect is not available.');
  const instanceId = `fx-${id(ctx)}` as EffectInstanceId;
  const timeline = updateClipIn(tl, clipId, (clip) => {
    let range: EffectInstance['range'] = null;
    if (def.defaultDurationSec !== null) {
      const start = Math.min(Math.max(0, (options.at ?? clip.start) - clip.start), Math.max(0, clip.duration - 0.05));
      range = { start: round3(start), end: round3(Math.min(clip.duration, start + def.defaultDurationSec)) };
    }
    const effect: EffectInstance = {
      id: instanceId,
      effectId,
      enabled: true,
      intensity: constant(options.intensity ?? def.defaultIntensity),
      params: options.params ?? {},
      range,
    };
    return { ...clip, effects: [...clip.effects, effect] };
  });
  return { timeline, effectInstanceId: instanceId };
}

export function updateEffect(
  tl: Timeline,
  clipId: string,
  effectInstanceId: string,
  patch: { enabled?: boolean; intensity?: number; params?: Record<string, EffectParamValue>; range?: { start: number; end: number } | null },
): Timeline {
  return updateClipIn(tl, clipId, (clip) => {
    const effect = clip.effects.find((e) => e.id === effectInstanceId);
    if (!effect) return fail('That effect is no longer on the clip.');
    const next: EffectInstance = { ...effect };
    if (patch.enabled !== undefined) next.enabled = patch.enabled;
    if (patch.intensity !== undefined) next.intensity = setValueAt(effect.intensity, 0, Math.min(1, Math.max(0, patch.intensity)));
    if (patch.params) next.params = { ...effect.params, ...patch.params };
    if (patch.range !== undefined) {
      if (patch.range === null) next.range = null;
      else {
        const start = Math.min(Math.max(0, patch.range.start), clip.duration - 0.02);
        const end = Math.min(clip.duration, Math.max(start + 0.02, patch.range.end));
        next.range = { start: round3(start), end: round3(end) };
      }
    }
    return { ...clip, effects: clip.effects.map((e) => (e === effect ? next : e)) };
  });
}

export function removeEffect(tl: Timeline, clipId: string, effectInstanceId: string): Timeline {
  return updateClipIn(tl, clipId, (clip) => ({ ...clip, effects: clip.effects.filter((e) => e.id !== effectInstanceId) }));
}

export function clipFilter(clip: Clip): { presetId: string; amount: number; instanceId: EffectInstanceId } | null {
  const e = clip.effects.find((x) => x.effectId === FILTER_EFFECT_ID);
  return e && typeof e.params.preset === 'string' ? { presetId: e.params.preset, amount: e.intensity.value, instanceId: e.id } : null;
}

/** Sets the clip's filter preset (one per clip) and its amount, or removes it with null. */
export function setFilter(tl: Timeline, clipId: string, presetId: string | null, amount: number, ctx: EditContext): Timeline {
  return updateClipIn(tl, clipId, (clip) => {
    const others = clip.effects.filter((e) => e.effectId !== FILTER_EFFECT_ID);
    if (presetId === null) return others.length === clip.effects.length ? clip : { ...clip, effects: others };
    const existing = clip.effects.find((e) => e.effectId === FILTER_EFFECT_ID);
    const filter: EffectInstance = {
      id: existing?.id ?? (`fx-${id(ctx)}` as EffectInstanceId),
      effectId: FILTER_EFFECT_ID,
      enabled: true,
      intensity: constant(Math.min(1, Math.max(0, amount))),
      params: { preset: presetId },
      range: null,
    };
    // The filter is applied first, so adjustments and effects build on it.
    return { ...clip, effects: [filter, ...others] };
  });
}

export function clipAdjustments(clip: Clip): Partial<GradeParams> {
  const e = clip.effects.find((x) => x.effectId === ADJUST_EFFECT_ID);
  const out: Partial<GradeParams> = {};
  for (const [k, v] of Object.entries(e?.params ?? {})) if (typeof v === 'number') out[k as keyof GradeParams] = v;
  return out;
}

/** Merges manual colour adjustments into the clip's single Adjust effect. Zero values are dropped. */
export function setAdjustments(tl: Timeline, clipId: string, values: Partial<GradeParams>, ctx: EditContext): Timeline {
  return updateClipIn(tl, clipId, (clip) => {
    const existing = clip.effects.find((e) => e.effectId === ADJUST_EFFECT_ID);
    const params: Record<string, EffectParamValue> = { ...(existing?.params ?? {}) };
    for (const [k, v] of Object.entries(values)) {
      if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) < 1e-6) delete params[k];
      else params[k] = Math.round(v * 1000) / 1000;
    }
    const others = clip.effects.filter((e) => e !== existing);
    if (Object.keys(params).length === 0) return { ...clip, effects: others };
    const adjust: EffectInstance = { id: existing?.id ?? (`fx-${id(ctx)}` as EffectInstanceId), effectId: ADJUST_EFFECT_ID, enabled: true, intensity: constant(1), params, range: null };
    const filterIndex = others.findIndex((e) => e.effectId === FILTER_EFFECT_ID);
    return { ...clip, effects: [...others.slice(0, filterIndex + 1), adjust, ...others.slice(filterIndex + 1)] };
  });
}

/** Longest transition into a clip: it plays over the start of the clip, so up to 80% of it, and at most 5 s. */
export const MAX_TRANSITION_SEC = 5;
export function maxTransitionSec(clip: Pick<Clip, 'duration'>): number {
  return round3(Math.max(0.1, Math.min(MAX_TRANSITION_SEC, clip.duration * 0.8)));
}

/** Seconds a transition rests at its midpoint (a pause between the shots). */
export function holdOf(tr: TransitionInstance | null | undefined): number {
  const v = tr?.params.holdSec;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * Sets the transition into a clip from the clip right before it. Needs a clip
 * that ends exactly where this one starts. The duration is limited to 80% of
 * the clip (at most 5 s). `holdSec` pauses at the transition's midpoint, for a
 * delay between shots; it counts towards the duration, so the duration grows
 * to fit it when needed. Omitted values keep the current ones.
 */
export function setTransition(tl: Timeline, clipId: string, transitionId: string | null, durationSec?: number, options: { holdSec?: number } = {}): Timeline {
  const { track, clip } = locate(tl, clipId);
  if (transitionId === null) return updateClipIn(tl, clipId, (c) => (c.transitionIn ? { ...c, transitionIn: null } : c));
  const def = transitionDefinition(transitionId);
  if (!def) return fail('That transition is not available.');
  const prev = adjacentPrevious(track, clip);
  if (!prev) return fail('A transition needs a clip directly before this one on the same track.');
  const max = maxTransitionSec(clip);
  const hold = round3(Math.min(max * 0.8, Math.max(0, options.holdSec ?? holdOf(clip.transitionIn))));
  const wanted = durationSec ?? clip.transitionIn?.durationSec ?? def.defaultDurationSec;
  // A hold needs time for the transition's two halves around it.
  const duration = round3(Math.min(max, Math.max(0.1, wanted, hold > 0 ? hold + 0.2 : 0)));
  const params: Record<string, EffectParamValue> = hold > 0 ? { holdSec: hold } : {};
  return updateClipIn(tl, clipId, (c) => ({ ...c, transitionIn: { transitionId, durationSec: duration, easing: c.transitionIn?.easing ?? { type: 'ease-in-out' }, params } }));
}

// ─── whole-video adjustments and markers ────────────────────────────────────

/**
 * Applies a filter to the whole edit through an adjustment clip on an effect
 * track, which grades every layer below it. Creates the track and clip if
 * needed, and stretches the clip to the edit's length.
 */
export function setGlobalFilter(tl: Timeline, presetId: string | null, amount: number, duration: number, ctx: EditContext): Timeline {
  let timeline = tl;
  let track = timeline.tracks.find((t) => t.kind === 'effect' && t.clips.some((c) => c.kind === 'adjustment'));
  if (!track) {
    if (presetId === null) return tl;
    const created = createTrack(timeline, 'effect', ctx, { name: 'FX · Look' });
    timeline = created.timeline;
    track = timeline.tracks.find((t) => t.id === created.trackId)!;
  }
  let adj = track.clips.find((c) => c.kind === 'adjustment');
  if (!adj) {
    adj = createAdjustmentClip(0, Math.max(MIN_CLIP_SEC, duration), ctx);
    timeline = replaceTrack(timeline, finalizeTrack(track, [...track.clips, adj]));
  } else if (Math.abs(adj.start) > 1e-6 || Math.abs(adj.duration - duration) > 1e-3) {
    const stretched = { ...adj, start: 0, duration: round3(Math.max(MIN_CLIP_SEC, duration)) };
    timeline = replaceTrack(timeline, finalizeTrack(track, track.clips.map((c) => (c === adj ? stretched : c))));
    adj = stretched;
  }
  return setFilter(timeline, adj.id, presetId, amount, ctx);
}

export function addMarker(tl: Timeline, time: number, label: string | null = null): Timeline {
  const marker = { time: round3(Math.max(0, time)), kind: 'user' as const, label };
  return { ...tl, markers: [...tl.markers, marker].sort((a, b) => a.time - b.time) };
}

export function removeUserMarker(tl: Timeline, time: number): Timeline {
  return { ...tl, markers: tl.markers.filter((m) => !(m.kind === 'user' && Math.abs(m.time - time) < TIME_EPSILON)) };
}

// ─── text, captions, looks, reframing (Phase 6) ─────────────────────────────

export const CAPTIONS_TRACK_ID = 'track-captions' as TrackId;

/**
 * Replaces the captions track's clips (creating the track on top of
 * everything, so grading and adjustment layers never tint captions).
 * An empty list removes the track.
 */
export function setCaptions(tl: Timeline, clips: readonly TextClip[]): Timeline {
  const existing = tl.tracks.find((t) => t.id === CAPTIONS_TRACK_ID);
  if (existing) assertUnlocked(existing);
  const others = tl.tracks.filter((t) => t.id !== CAPTIONS_TRACK_ID);
  if (clips.length === 0) return { ...tl, tracks: others };
  const base: Track = existing ?? { id: CAPTIONS_TRACK_ID, kind: 'text', name: 'Captions', hidden: false, locked: false, muted: false, magnetic: false, clips: [] };
  // Captions come from speech and never overlap; trim any that would.
  const sorted = [...clips].sort((a, b) => a.start - b.start).map((c, i, arr) => {
    const next = arr[i + 1];
    return next && c.start + c.duration > next.start ? { ...c, duration: round3(Math.max(MIN_CLIP_SEC, next.start - c.start)) } : c;
  });
  return { ...tl, tracks: [...others, finalizeTrack(base, sorted)] };
}

export function createTextClip(text: string, start: number, duration: number, style: TextStyle, ctx: EditContext, options: { y?: number; animation?: string; templateId?: string | null } = {}): TextClip {
  const transform = identityTransform();
  transform.y = constant(options.y ?? 0);
  return {
    id: id(ctx) as ClipId,
    kind: 'text',
    start: round3(Math.max(0, start)),
    duration: round3(Math.max(MIN_CLIP_SEC, duration)),
    transform,
    blendMode: 'normal',
    effects: [],
    transitionIn: null,
    aiDecisionId: null,
    text: text.slice(0, 2000),
    style,
    animationPresetId: options.animation ?? 'pop',
    templateId: options.templateId ?? null,
  };
}

/** A sticker clip, drawn from the bundled sticker library. */
export function createStickerClip(stickerId: string, start: number, duration: number, ctx: EditContext, options: { x?: number; y?: number; scale?: number } = {}): StickerClip {
  const transform = identityTransform();
  transform.x = constant(options.x ?? 0);
  transform.y = constant(options.y ?? 0);
  transform.scale = constant(options.scale ?? 1);
  return {
    id: id(ctx) as ClipId,
    kind: 'sticker',
    start: round3(Math.max(0, start)),
    duration: round3(Math.max(MIN_CLIP_SEC, duration)),
    transform,
    blendMode: 'normal',
    effects: [],
    transitionIn: null,
    aiDecisionId: null,
    stickerId: stickerId.slice(0, 64),
  };
}

/**
 * Edits a text clip. When the words of a caption are edited and their count is
 * unchanged, the timings carry over word for word, so karaoke and word-pop
 * still follow the speech; otherwise the timings are dropped.
 */
export function updateText(tl: Timeline, clipId: string, patch: { text?: string; style?: Partial<TextStyle>; animationPresetId?: string; templateId?: string | null }): Timeline {
  return updateClipIn(tl, clipId, (clip) => {
    if (clip.kind !== 'text') return fail('Only text clips have text.');
    const out: TextClip = { ...clip, style: { ...clip.style, ...patch.style } };
    if (patch.animationPresetId !== undefined) out.animationPresetId = patch.animationPresetId;
    if (patch.templateId !== undefined) out.templateId = patch.templateId;
    if (patch.text !== undefined && patch.text !== clip.text) {
      out.text = patch.text.slice(0, 2000);
      const parts = out.text.split(/\s+/).filter(Boolean);
      if (clip.words && clip.words.length === parts.length) out.words = clip.words.map((w, i) => ({ ...w, text: parts[i]! }));
      else delete out.words;
    }
    return out;
  });
}

/** Applies one caption look to every text clip on the captions track. */
export function restyleCaptions(tl: Timeline, style: TextStyle, animation: string, templateId: string, y: number): Timeline {
  const track = tl.tracks.find((t) => t.id === CAPTIONS_TRACK_ID);
  if (!track) return tl;
  assertUnlocked(track);
  const clips = track.clips.map((c) => (c.kind === 'text' ? { ...c, style, animationPresetId: animation, templateId, transform: { ...c.transform, y: constant(y) } } : c));
  return replaceTrack(tl, finalizeTrack(track, clips));
}

/** Puts the same transition (and optionally length and hold) on every cut of a track, or removes them all with null. */
export function setTransitionsOnCuts(tl: Timeline, trackId: string, transitionId: string | null, durationSec?: number, options: { holdSec?: number } = {}): Timeline {
  let out = tl;
  const track = tl.tracks.find((t) => t.id === trackId);
  if (!track) return tl;
  for (const clip of track.clips) {
    if (!adjacentPrevious(out.tracks.find((t) => t.id === trackId)!, clip)) continue;
    out = setTransition(out, clip.id, transitionId, durationSec, options);
  }
  return out;
}

/** Sets the position animation produced by auto reframe. Null leaves an axis alone. */
export function setReframe(tl: Timeline, clipId: string, x: AnimatableNumber | null, y: AnimatableNumber | null): Timeline {
  return updateClipIn(tl, clipId, (clip) => ({ ...clip, transform: { ...clip.transform, ...(x ? { x } : {}), ...(y ? { y } : {}) } }));
}

/** Swaps the artwork of a sticker clip. */
export function setSticker(tl: Timeline, clipId: string, stickerId: string): Timeline {
  return updateClipIn(tl, clipId, (clip) => (clip.kind === 'sticker' ? { ...clip, stickerId: stickerId.slice(0, 64) } : fail('Only sticker clips have artwork.')));
}

// ─── audio ──────────────────────────────────────────────────────────────────

const linear = { type: 'linear' } as const;

/** Volume a clip plays at outside its fades: its level in the middle. */
function baseVolume(clip: MediaClip): number {
  return Math.min(1, Math.max(0, valueAt(clip.volume, clip.duration / 2)));
}

/**
 * Fades a clip's sound in and out over the given seconds (0 for none). This
 * rewrites the clip's volume keyframes around its current level.
 */
export function setVolumeFades(tl: Timeline, clipId: string, fadeInSec: number, fadeOutSec: number): Timeline {
  return updateClipIn(tl, clipId, (clip) => {
    if (clip.kind !== 'media') return fail('Only video and audio clips have sound.');
    const d = clip.duration;
    const level = baseVolume(clip);
    const fin = round3(Math.min(Math.max(0, fadeInSec), d / 2));
    const fout = round3(Math.min(Math.max(0, fadeOutSec), d / 2));
    if (fin <= 0 && fout <= 0) return { ...clip, volume: constant(level) };
    const keys = [];
    if (fin > 0) keys.push({ time: 0, value: 0, easing: linear }, { time: fin, value: level, easing: linear });
    else keys.push({ time: 0, value: level, easing: linear });
    if (fout > 0) keys.push({ time: round3(d - fout), value: level, easing: linear }, { time: round3(d), value: 0, easing: linear });
    else keys.push({ time: round3(d), value: level, easing: linear });
    return { ...clip, volume: { value: level, keyframes: keys.filter((k, i, all) => i === 0 || k.time > all[i - 1]!.time + 1e-6) } };
  });
}

/** The fades currently on a clip's volume, as written by setVolumeFades (0 when there is none). */
export function volumeFades(clip: MediaClip): { fadeIn: number; fadeOut: number } {
  const k = clip.volume.keyframes;
  if (k.length < 2) return { fadeIn: 0, fadeOut: 0 };
  const first = k[0]!;
  const last = k[k.length - 1]!;
  return {
    fadeIn: first.time === 0 && first.value === 0 ? k[1]!.time : 0,
    fadeOut: last.value === 0 && Math.abs(last.time - clip.duration) < 1e-3 ? round3(clip.duration - k[k.length - 2]!.time) : 0,
  };
}

/**
 * Lowers the other audio tracks (music) while a voice track has sound, so the
 * voice is easy to hear. `level` is the fraction of the music's volume kept
 * under the voice. Rewrites the volume keyframes of the affected clips; with
 * level 1 it restores flat volume.
 */
export function duckUnder(tl: Timeline, voiceTrackId: string, level = 0.25, rampSec = 0.25): Timeline {
  const voice = tl.tracks.find((t) => t.id === voiceTrackId);
  if (!voice) return fail('That voice track is no longer on the timeline.');
  const ranges = voice.clips.filter((c) => c.kind === 'media' && !c.muted).map((c) => [c.start, clipEnd(c)] as const);
  let out = tl;
  for (const track of tl.tracks) {
    if (track.id === voiceTrackId || track.kind !== 'audio' || track.locked) continue;
    for (const clip of track.clips) {
      if (clip.kind !== 'media') continue;
      const base = baseVolume(clip);
      const d = clip.duration;
      const local = ranges
        .map(([a, b]) => [Math.max(0, a - clip.start), Math.min(d, b - clip.start)] as const)
        .filter(([a, b]) => b > a + 1e-3)
        .sort((x, y) => x[0] - y[0]);
      // Merge dips closer than two ramps, so the music does not bob up between sentences.
      const merged: [number, number][] = [];
      for (const [a, b] of local) {
        const lastRange = merged[merged.length - 1];
        if (lastRange && a - lastRange[1] < rampSec * 2) lastRange[1] = Math.max(lastRange[1], b);
        else merged.push([a, b]);
      }
      if (!merged.length || level >= 1) {
        if (clip.volume.keyframes.length) out = updateClipIn(out, clip.id, (c) => (c.kind === 'media' ? { ...c, volume: constant(base) } : c));
        continue;
      }
      const low = base * Math.max(0, level);
      const keys: { time: number; value: number; easing: typeof linear }[] = [{ time: 0, value: base, easing: linear }];
      for (const [a, b] of merged) {
        const down = Math.max(0, a - rampSec);
        const up = Math.min(d, b + rampSec);
        if (down > keys[keys.length - 1]!.time + 1e-3) keys.push({ time: round3(down), value: base, easing: linear });
        keys.push({ time: round3(Math.max(a, keys[keys.length - 1]!.time + 1e-3)), value: low, easing: linear });
        keys.push({ time: round3(Math.max(b, keys[keys.length - 1]!.time + 1e-3)), value: low, easing: linear });
        if (up > b + 1e-3) keys.push({ time: round3(up), value: base, easing: linear });
      }
      if (keys[keys.length - 1]!.time < d - 1e-3) keys.push({ time: round3(d), value: base, easing: linear });
      const clean = keys.filter((k, i, all) => k.time <= d + 1e-6 && (i === 0 || k.time > all[i - 1]!.time + 1e-6));
      out = updateClipIn(out, clip.id, (c) => (c.kind === 'media' ? { ...c, volume: { value: base, keyframes: clean } } : c));
    }
  }
  return out;
}

// ─── reel templates ─────────────────────────────────────────────────────────

/** Prefix of templateId on titles a reel template placed, so applying another template replaces them. */
export const REEL_TEXT_PREFIX = 'reel:';

export interface TemplateSource {
  mediaId: MediaId;
  durationSec: number;
}

/**
 * Builds the main track from a reel template: one shot per slot, filled from
 * the given videos in turn (each video continues where its last shot ended),
 * with the template's transitions, effects, titles and whole-video filter.
 * Other tracks (music, the user's own overlays and captions) are kept; titles
 * from a previously applied template are replaced. One pure edit, so one undo.
 */
export function applyReelTemplate(
  tl: Timeline,
  template: ReelTemplate,
  sources: readonly TemplateSource[],
  size: { width: number; height: number },
  ctx: EditContext,
  options: { muteClipAudio?: boolean } = {},
): Timeline {
  const usable = sources.filter((s) => s.durationSec >= MIN_CLIP_SEC);
  if (!usable.length) return fail('Add at least one video clip to the project to use a template.');
  let out = tl;
  let main = out.tracks.find((t) => t.kind === 'video' && t.magnetic) ?? out.tracks.find((t) => t.kind === 'video');
  if (!main) {
    const created = createTrack(out, 'video', ctx, { name: 'V1 · Main', magnetic: true });
    const track = created.timeline.tracks.find((t) => t.id === created.trackId)!;
    out = { ...created.timeline, tracks: [track, ...created.timeline.tracks.filter((t) => t !== track)] };
    main = track;
  }
  assertUnlocked(main);

  const cursors = new Map<string, number>();
  const shots = template.slots.map((slot, i) => {
    const src = usable[i % usable.length]!;
    const length = Math.max(MIN_CLIP_SEC, Math.min(slot.duration, src.durationSec));
    let at = cursors.get(src.mediaId) ?? 0;
    if (at + length > src.durationSec - 0.01) at = 0;
    cursors.set(src.mediaId, at + length);
    return createMediaClip(src.mediaId, { kind: 'video', durationSec: src.durationSec }, ctx, { sourceStart: round3(at), duration: round3(length), muted: options.muteClipAudio });
  });
  out = replaceTrack(out, finalizeTrack(main, shots));

  template.slots.forEach((slot, i) => {
    const shot = shots[i]!;
    if (i > 0 && slot.transition) out = setTransition(out, shot.id, slot.transition, slot.transitionSec, { holdSec: slot.holdSec ?? 0 });
    for (const effectId of slot.effects ?? []) if (effectDefinition(effectId)) out = addEffect(out, shot.id, effectId, ctx, { at: findClip(out, shot.id)!.clip.start }).timeline;
  });

  // Titles: drop the previous template's, then add this one's over their shots.
  out = {
    ...out,
    tracks: out.tracks.map((t) => (t.kind === 'text' && t.clips.some((c) => c.kind === 'text' && c.templateId?.startsWith(REEL_TEXT_PREFIX)) ? { ...t, clips: t.clips.filter((c) => !(c.kind === 'text' && c.templateId?.startsWith(REEL_TEXT_PREFIX))) } : t)),
  };
  const titled = template.slots.map((slot, i) => ({ slot, shot: findClip(out, shots[i]!.id)!.clip })).filter((x) => x.slot.text);
  if (titled.length) {
    let titles = out.tracks.find((t) => t.kind === 'text' && t.id !== CAPTIONS_TRACK_ID && !t.locked);
    if (!titles) {
      const created = createTrack(out, 'text', ctx, { name: 'Titles' });
      out = created.timeline;
      titles = out.tracks.find((t) => t.id === created.trackId)!;
    }
    for (const { slot, shot } of titled) {
      const preset = TEXT_PRESETS.find((p) => p.id === slot.text!.presetId) ?? TEXT_PRESETS[0]!;
      const style = textPresetStyle(preset, size.width, size.height);
      const clip = createTextClip(slot.text!.content, shot.start, shot.duration, style, ctx, { y: Math.round(preset.positionY * size.height), animation: preset.animation, templateId: `${REEL_TEXT_PREFIX}${template.id}` });
      out = insertClip(out, titles.id, clip, shot.start, ctx);
    }
  }

  return setGlobalFilter(out, template.filterPresetId, template.filterAmount, Math.max(MIN_CLIP_SEC, timelineDuration(out)), ctx);
}
