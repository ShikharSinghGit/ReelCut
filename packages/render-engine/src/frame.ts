import { ease, valueAt } from '@reelai/animation-engine';
import { evaluateEffects, transitionDefinition, type EffectUniforms, type GradeParams } from '@reelai/effects-library';
import type { BlendMode, Clip, MediaClip, MediaId, Timeline, Track, Transform } from '@reelai/shared-types';
import { adjacentPrevious, clipAt } from '@reelai/timeline-engine';
import type { StickerLayer } from './stickers';
import type { TextLayer } from './text';

export interface LayerTransform {
  /** Offset from the frame centre in output pixels; +y is down. */
  x: number;
  y: number;
  scale: number;
  /** Degrees clockwise. */
  rotation: number;
  opacity: number;
  crop: Transform['crop'];
}

/** One media frame placed in the output. `key` (the clip id) names the source the caller must provide. */
export interface MediaLayer {
  kind: 'media';
  key: string;
  trackId: string;
  mediaId: MediaId;
  /** Source time to show, in seconds. */
  sourceTime: number;
  transform: LayerTransform;
  blend: BlendMode;
  grade: GradeParams;
  fx: EffectUniforms;
}

/** Two media frames mixed by a transition. */
export interface TransitionLayer {
  kind: 'transition';
  transitionId: string;
  code: number;
  /** Eased progress, 0 to 1. */
  progress: number;
  from: MediaLayer;
  to: MediaLayer;
  blend: BlendMode;
}

/** Grades and effects applied to everything below it. */
export interface AdjustmentLayer {
  kind: 'adjustment';
  key: string;
  grade: GradeParams;
  fx: EffectUniforms;
}

export type Layer = MediaLayer | TransitionLayer | AdjustmentLayer | TextLayer | StickerLayer;

export interface FrameDescription {
  time: number;
  /** Output size in pixels. Transforms are in these units; compositors scale them to their canvas. */
  width: number;
  height: number;
  /** Bottom to top. */
  layers: Layer[];
}

export interface FrameContext {
  width: number;
  height: number;
  /** Source length, to hold the last frame when a transition runs past a clip's source. */
  mediaDuration(id: MediaId): number | null;
}

const VISUAL_TRACKS = new Set<Track['kind']>(['video', 'overlay']);
/** Keep requested times this far inside the source so the decoder has a frame to show. */
const END_GUARD = 0.04;

function layerTransform(t: Transform, local: number): LayerTransform {
  return {
    x: valueAt(t.x, local),
    y: valueAt(t.y, local),
    scale: valueAt(t.scale, local),
    rotation: valueAt(t.rotation, local),
    opacity: Math.min(1, Math.max(0, valueAt(t.opacity, local))),
    crop: t.crop,
  };
}

function clampSource(clip: MediaClip, sourceTime: number, ctx: FrameContext): number {
  const max = ctx.mediaDuration(clip.mediaId);
  const upper = max !== null ? max - END_GUARD : Number.POSITIVE_INFINITY;
  return Math.max(0, Math.min(upper, sourceTime));
}

function mediaLayer(track: Track, clip: MediaClip, t: number, ctx: FrameContext): MediaLayer {
  const local = Math.min(clip.duration, Math.max(0, t - clip.start));
  const { grade, fx } = evaluateEffects(clip.effects, local, clip.duration);
  return {
    kind: 'media',
    key: clip.id,
    trackId: track.id,
    mediaId: clip.mediaId,
    sourceTime: clampSource(clip, clip.sourceStart + (t - clip.start) * clip.speed, ctx),
    transform: layerTransform(clip.transform, local),
    blend: clip.blendMode,
    grade,
    fx,
  };
}

/** The transition into `clip` at time t, if one is running. */
export function activeTransition(track: Track, clip: Clip, t: number): { prev: Clip; progress: number; transitionId: string; code: number } | null {
  const tr = clip.transitionIn;
  if (!tr || tr.durationSec <= 0) return null;
  const local = t - clip.start;
  // The epsilon keeps frame times like 14 / 10 (1.3999…) from counting as inside a transition that ends at 1.4.
  if (local < -1e-9 || local >= tr.durationSec - 1e-9) return null;
  const def = transitionDefinition(tr.transitionId);
  const prev = adjacentPrevious(track, clip);
  if (!def || !prev) return null;
  return { prev, progress: ease(tr.easing, transitionPhase(local, tr.durationSec, holdSec(tr.params.holdSec, tr.durationSec))), transitionId: tr.transitionId, code: def.code };
}

function holdSec(v: unknown, duration: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(v, duration * 0.9) : 0;
}

/**
 * Linear progress (0 to 1) through a transition of `duration` seconds that
 * rests at its midpoint for `hold` seconds: the first half plays, the frame
 * holds at 0.5 (fully black for a dip to black), then the second half plays.
 */
export function transitionPhase(local: number, duration: number, hold = 0): number {
  if (duration <= 0) return 1;
  const h = Math.min(Math.max(0, hold), duration * 0.9);
  const half = (duration - h) / 2;
  if (h <= 0) return Math.min(1, Math.max(0, local / duration));
  if (local <= half) return 0.5 * Math.max(0, local / half);
  if (local <= half + h) return 0.5;
  return Math.min(1, 0.5 + 0.5 * ((local - half - h) / half));
}

/**
 * Everything visible at time t, bottom to top. Pure and framework-free: the
 * preview and the export both draw from this, so they show the same frame.
 * Hidden tracks are skipped.
 */
export function describeFrame(tl: Timeline, t: number, ctx: FrameContext): FrameDescription {
  const layers: Layer[] = [];
  for (const track of tl.tracks) {
    if (track.hidden) continue;
    if (track.kind === 'effect') {
      const clip = clipAt(track, t);
      if (clip?.kind === 'adjustment') {
        const local = t - clip.start;
        const { grade, fx } = evaluateEffects(clip.effects, local, clip.duration);
        layers.push({ kind: 'adjustment', key: clip.id, grade, fx });
      }
      continue;
    }
    if (!VISUAL_TRACKS.has(track.kind) && track.kind !== 'text') continue;
    const clip = clipAt(track, t);
    if (clip?.kind === 'text') {
      const local = Math.min(clip.duration, Math.max(0, t - clip.start));
      layers.push({
        kind: 'text',
        key: clip.id,
        text: clip.text,
        style: clip.style,
        words: clip.words ?? [],
        animation: clip.animationPresetId ?? 'none',
        local,
        duration: clip.duration,
        transform: layerTransform(clip.transform, local),
      });
      continue;
    }
    if (clip?.kind === 'sticker') {
      const local = Math.min(clip.duration, Math.max(0, t - clip.start));
      layers.push({ kind: 'sticker', key: clip.id, stickerId: clip.stickerId, local, duration: clip.duration, transform: layerTransform(clip.transform, local) });
      continue;
    }
    if (!clip || clip.kind !== 'media') continue;
    const to = mediaLayer(track, clip, t, ctx);
    const tr = activeTransition(track, clip, t);
    if (tr && tr.prev.kind === 'media') {
      // The outgoing clip runs on past its out point during the transition.
      const from = mediaLayer(track, tr.prev, t, ctx);
      layers.push({ kind: 'transition', transitionId: tr.transitionId, code: tr.code, progress: tr.progress, from, to, blend: clip.blendMode });
    } else {
      layers.push(to);
    }
  }
  return { time: t, width: ctx.width, height: ctx.height, layers };
}

export interface FrameSourceRequest {
  key: string;
  trackId: string;
  mediaId: MediaId;
  sourceTime: number;
}

/** The media frames a description needs, one per layer key. */
export function frameSources(frame: FrameDescription): FrameSourceRequest[] {
  const out: FrameSourceRequest[] = [];
  const add = (l: MediaLayer) => out.push({ key: l.key, trackId: l.trackId, mediaId: l.mediaId, sourceTime: l.sourceTime });
  for (const l of frame.layers) {
    if (l.kind === 'media') add(l);
    else if (l.kind === 'transition') {
      add(l.from);
      add(l.to);
    }
  }
  return out;
}

export interface AudibleClip {
  key: string;
  trackId: string;
  mediaId: MediaId;
  sourceTime: number;
  speed: number;
  /** Linear gain, 0 to 1. */
  gain: number;
}

/**
 * Clips whose sound plays at time t: clips on unmuted video, overlay and audio
 * tracks that are not muted themselves. During a transition the two clips
 * cross-fade.
 */
export function audibleAt(tl: Timeline, t: number, ctx: Pick<FrameContext, 'mediaDuration'>): AudibleClip[] {
  const out: AudibleClip[] = [];
  const full = { ...ctx, width: 0, height: 0 };
  for (const track of tl.tracks) {
    if (track.muted || !(track.kind === 'audio' || VISUAL_TRACKS.has(track.kind))) continue;
    const clip = clipAt(track, t);
    if (!clip || clip.kind !== 'media') continue;
    const local = t - clip.start;
    const tr = activeTransition(track, clip, t);
    const add = (c: MediaClip, gain: number) => {
      if (c.muted || gain <= 0) return;
      out.push({ key: c.id, trackId: track.id, mediaId: c.mediaId, sourceTime: clampSource(c, c.sourceStart + (t - c.start) * c.speed, full), speed: c.speed, gain: Math.min(1, gain) });
    };
    add(clip, valueAt(clip.volume, local) * (tr ? tr.progress : 1));
    if (tr && tr.prev.kind === 'media') add(tr.prev, valueAt(tr.prev.volume, tr.prev.duration) * (1 - tr.progress));
  }
  return out;
}
