import {
  constant,
  type AnimatableNumber,
  type BlendMode,
  type Clip,
  type ClipId,
  type Easing,
  type EffectInstance,
  type EffectInstanceId,
  type EffectParamValue,
  type Keyframe,
  type Marker,
  type MediaId,
  type Timeline,
  type Track,
  type TrackId,
  type TrackKind,
  type TransitionInstance,
  type Transform,
} from '@reelai/shared-types';
import { clipEnd, MIN_CLIP_SEC, round3, TIME_EPSILON } from './query';

/**
 * Deep validation for timelines from outside the app (imported project files)
 * or older versions. Storage checks the outer shape with Zod; this checks
 * every clip, keyframe and effect, replaces bad values with defaults, drops
 * what cannot be repaired, and reports what it changed. The result satisfies
 * the editor's invariants: clips sorted, no overlaps, magnetic tracks packed.
 */

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, def: number, min = -Infinity, max = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
const str = (v: unknown, def: string, max = 200) => (typeof v === 'string' ? v.slice(0, max) : def);
const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
/** Accepts hex and rgb()/rgba() colours only, so a style string cannot carry anything else. */
const colour = <D extends string | null>(v: unknown, def: D): string | D =>
  typeof v === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\))$/i.test(v.trim()) ? v.trim() : def;

const TRACK_KINDS: TrackKind[] = ['video', 'audio', 'text', 'overlay', 'effect'];
const BLEND_MODES: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'lighten', 'darken', 'add'];
const MARKER_KINDS: Marker['kind'][] = ['beat', 'strong-beat', 'bass-drop', 'section', 'user'];
const MAX_KEYFRAMES = 500;
const MAX_EFFECTS = 32;

function easing(v: unknown): Easing {
  if (!isObj(v)) return { type: 'ease-in-out' };
  switch (v.type) {
    case 'linear':
    case 'ease-in':
    case 'ease-out':
    case 'ease-in-out':
    case 'hold':
      return { type: v.type };
    case 'cubic-bezier':
      return { type: 'cubic-bezier', x1: num(v.x1, 0.42, 0, 1), y1: num(v.y1, 0, -2, 3), x2: num(v.x2, 0.58, 0, 1), y2: num(v.y2, 1, -2, 3) };
    case 'spring':
      return { type: 'spring', stiffness: num(v.stiffness, 170, 1, 2000), damping: num(v.damping, 12, 0.1, 500) };
    default:
      return { type: 'ease-in-out' };
  }
}

function animatable(v: unknown, def: number, min: number, max: number): AnimatableNumber {
  if (!isObj(v)) return constant(def);
  const keyframes: Keyframe[] = Array.isArray(v.keyframes)
    ? v.keyframes
        .filter(isObj)
        .slice(0, MAX_KEYFRAMES)
        .filter((k) => typeof k.time === 'number' && Number.isFinite(k.time) && k.time >= 0 && typeof k.value === 'number' && Number.isFinite(k.value))
        .map((k) => ({ time: k.time as number, value: Math.min(max, Math.max(min, k.value as number)), easing: easing(k.easing) }))
        .sort((a, b) => a.time - b.time)
    : [];
  return { value: keyframes[0]?.value ?? num(v.value, def, min, max), keyframes };
}

function transform(v: unknown): Transform {
  const t = isObj(v) ? v : {};
  const crop = isObj(t.crop) ? t.crop : {};
  return {
    x: animatable(t.x, 0, -4000, 4000),
    y: animatable(t.y, 0, -4000, 4000),
    scale: animatable(t.scale, 1, 0.1, 5),
    rotation: animatable(t.rotation, 0, -360, 360),
    opacity: animatable(t.opacity, 1, 0, 1),
    crop: { top: num(crop.top, 0, 0, 0.45), right: num(crop.right, 0, 0, 0.45), bottom: num(crop.bottom, 0, 0, 0.45), left: num(crop.left, 0, 0, 0.45) },
  };
}

function params(v: unknown): Record<string, EffectParamValue> {
  const out: Record<string, EffectParamValue> = {};
  if (!isObj(v)) return out;
  for (const [k, value] of Object.entries(v).slice(0, 40)) {
    if (k.length > 40 || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (typeof value === 'number' && Number.isFinite(value)) out[k] = value;
    else if (typeof value === 'boolean') out[k] = value;
    else if (typeof value === 'string') out[k] = value.slice(0, 200);
  }
  return out;
}

function effect(v: unknown, duration: number, index: number): EffectInstance | null {
  if (!isObj(v) || typeof v.effectId !== 'string') return null;
  let range: EffectInstance['range'] = null;
  if (isObj(v.range)) {
    const start = num(v.range.start, 0, 0, duration);
    const end = num(v.range.end, duration, 0, duration);
    if (end - start < 0.02) return null;
    range = { start, end };
  }
  return {
    id: str(v.id, `fx-repaired-${index}`, 128) as EffectInstanceId,
    effectId: v.effectId.slice(0, 64),
    enabled: bool(v.enabled, true),
    intensity: animatable(v.intensity, 1, 0, 1),
    params: params(v.params),
    range,
  };
}

function transition(v: unknown): TransitionInstance | null {
  if (!isObj(v) || typeof v.transitionId !== 'string') return null;
  return { transitionId: v.transitionId.slice(0, 64), durationSec: num(v.durationSec, 0.5, 0.05, 5), easing: easing(v.easing), params: params(v.params) };
}

function clip(v: unknown, mediaIds: ReadonlySet<string> | null, fixes: string[]): Clip | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  const start = num(v.start, NaN);
  const duration = num(v.duration, NaN);
  if (!(start >= 0) || !(duration >= MIN_CLIP_SEC / 2)) {
    fixes.push('Removed a clip with an invalid position or length.');
    return null;
  }
  const effects = (Array.isArray(v.effects) ? v.effects.slice(0, MAX_EFFECTS) : [])
    .map((e, i) => effect(e, duration, i))
    .filter((e): e is EffectInstance => e !== null);
  const base = {
    id: v.id.slice(0, 128) as ClipId,
    start: round3(start),
    duration: round3(duration),
    transform: transform(v.transform),
    blendMode: BLEND_MODES.includes(v.blendMode as BlendMode) ? (v.blendMode as BlendMode) : 'normal',
    effects,
    transitionIn: transition(v.transitionIn),
    aiDecisionId: typeof v.aiDecisionId === 'string' ? v.aiDecisionId.slice(0, 128) : null,
  };
  if (v.kind === 'media') {
    if (typeof v.mediaId !== 'string' || (mediaIds && !mediaIds.has(v.mediaId))) {
      fixes.push('Removed a clip whose media is not in the project.');
      return null;
    }
    const speed = num(v.speed, 1, 0.0625, 16);
    const sourceStart = num(v.sourceStart, 0, 0);
    return {
      ...base,
      kind: 'media',
      mediaId: v.mediaId as MediaId,
      sourceStart,
      sourceEnd: round3(sourceStart + duration * speed),
      speed,
      reversed: false,
      volume: animatable(v.volume, 1, 0, 1),
      muted: bool(v.muted, false),
    };
  }
  if (v.kind === 'adjustment') return { ...base, kind: 'adjustment' };
  if (v.kind === 'text') {
    const style = isObj(v.style) ? v.style : {};
    const words = (Array.isArray(v.words) ? v.words.slice(0, 2000) : [])
      .filter(isObj)
      .filter((w) => typeof w.text === 'string' && typeof w.start === 'number' && typeof w.end === 'number' && Number.isFinite(w.start) && Number.isFinite(w.end))
      .map((w) => ({ text: (w.text as string).slice(0, 60), start: Math.max(0, w.start as number), end: Math.max(w.start as number, w.end as number) }));
    return {
      ...base,
      kind: 'text',
      text: str(v.text, '', 2000),
      style: {
        fontFamily: str(style.fontFamily, 'Geist', 80),
        fontSize: num(style.fontSize, 64, 4, 600),
        fontWeight: num(style.fontWeight, 700, 100, 900),
        color: colour(style.color, '#ffffff') ?? '#ffffff',
        align: style.align === 'left' || style.align === 'right' ? style.align : 'center',
        strokeColor: colour(style.strokeColor, null),
        strokeWidth: num(style.strokeWidth, 0, 0, 40),
        backgroundColor: colour(style.backgroundColor, null),
        highlightColor: colour(style.highlightColor, null),
        uppercase: bool(style.uppercase, false),
        shadow: num(style.shadow, 0, 0, 80),
        ...(typeof style.letterSpacing === 'number' ? { letterSpacing: num(style.letterSpacing, 0, -20, 80) } : {}),
        ...(typeof style.lineHeight === 'number' ? { lineHeight: num(style.lineHeight, 1.22, 0.7, 3) } : {}),
        ...(style.italic === true ? { italic: true } : {}),
      },
      animationPresetId: typeof v.animationPresetId === 'string' ? v.animationPresetId.slice(0, 64) : null,
      templateId: typeof v.templateId === 'string' ? v.templateId.slice(0, 64) : null,
      ...(words.length ? { words } : {}),
    };
  }
  if (v.kind === 'sticker' && typeof v.stickerId === 'string') return { ...base, kind: 'sticker', stickerId: v.stickerId.slice(0, 64) };
  fixes.push('Removed a clip of an unknown kind.');
  return null;
}

export function repairTimeline(raw: unknown, mediaIds: ReadonlySet<string> | null = null): { timeline: Timeline; fixes: string[] } {
  const fixes: string[] = [];
  const src = isObj(raw) ? raw : {};
  const seenClips = new Set<string>();
  const seenTracks = new Set<string>();
  const tracks: Track[] = [];
  for (const [i, t] of (Array.isArray(src.tracks) ? src.tracks.slice(0, 64) : []).entries()) {
    if (!isObj(t) || !TRACK_KINDS.includes(t.kind as TrackKind)) {
      fixes.push('Removed a track of an unknown kind.');
      continue;
    }
    let trackId = str(t.id, `track-repaired-${i}`, 128);
    if (seenTracks.has(trackId)) trackId = `${trackId}-${i}`;
    seenTracks.add(trackId);
    const magnetic = bool(t.magnetic, false);
    let clips = (Array.isArray(t.clips) ? t.clips.slice(0, 5000) : [])
      .map((c) => clip(c, mediaIds, fixes))
      .filter((c): c is Clip => c !== null)
      .filter((c) => {
        if (seenClips.has(c.id)) {
          fixes.push('Removed a clip with a duplicate id.');
          return false;
        }
        seenClips.add(c.id);
        return true;
      })
      .sort((a, b) => a.start - b.start);
    if (magnetic) {
      let at = 0;
      clips = clips.map((c) => {
        const out = Math.abs(c.start - at) > TIME_EPSILON ? { ...c, start: round3(at) } : c;
        at += c.duration;
        return out;
      });
    } else {
      const kept: Clip[] = [];
      for (const c of clips) {
        const prev = kept[kept.length - 1];
        if (prev && c.start < clipEnd(prev) - TIME_EPSILON) {
          fixes.push('Removed a clip that overlapped another on the same track.');
          continue;
        }
        kept.push(c);
      }
      clips = kept;
    }
    tracks.push({
      id: trackId as TrackId,
      kind: t.kind as TrackKind,
      name: str(t.name, `Track ${i + 1}`, 40) || `Track ${i + 1}`,
      hidden: bool(t.hidden, false),
      locked: bool(t.locked, false),
      muted: bool(t.muted, false),
      magnetic,
      clips,
    });
  }
  const markers: Marker[] = (Array.isArray(src.markers) ? src.markers.slice(0, 20_000) : [])
    .filter(isObj)
    .filter((m) => typeof m.time === 'number' && Number.isFinite(m.time) && m.time >= 0 && MARKER_KINDS.includes(m.kind as Marker['kind']))
    .map((m) => ({ time: m.time as number, kind: m.kind as Marker['kind'], label: typeof m.label === 'string' ? m.label.slice(0, 80) : null }))
    .sort((a, b) => a.time - b.time);
  return { timeline: { tracks, markers }, fixes: [...new Set(fixes)] };
}

/** Problems with a timeline's invariants. Empty when it is valid. Used by tests and debug checks. */
export function validateTimeline(tl: Timeline): string[] {
  const issues: string[] = [];
  for (const track of tl.tracks) {
    let prevEnd = 0;
    for (const [i, c] of track.clips.entries()) {
      if (!(c.duration > 0)) issues.push(`${track.name}: clip ${i} has no length`);
      if (track.magnetic && Math.abs(c.start - prevEnd) > TIME_EPSILON) issues.push(`${track.name}: clip ${i} leaves a gap on a magnetic track`);
      if (c.start < prevEnd - TIME_EPSILON) issues.push(`${track.name}: clip ${i} overlaps the previous clip`);
      if (c.kind === 'media' && Math.abs(c.sourceEnd - c.sourceStart - c.duration * c.speed) > 0.01) issues.push(`${track.name}: clip ${i} source range does not match its length`);
      prevEnd = clipEnd(c);
    }
  }
  return issues;
}
