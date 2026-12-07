import {
  type Clip,
  constant,
  identityTransform,
  type AudioAnalysis,
  type ClipId,
  type EditDecision,
  type MarkerKind,
  type MediaClip,
  type MediaId,
  type Marker,
  type Timeline,
  type TrackId,
} from '@reelai/shared-types';
import { chooseTransition, placeEffects, type EffectContext } from './effects';

export interface TimelineContext extends EffectContext {
  musicMediaId: MediaId | null;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

function mediaClip(id: string, mediaId: MediaId, start: number, duration: number, sourceStart: number, speed: number, muted: boolean): MediaClip {
  return {
    id: id as ClipId,
    kind: 'media',
    mediaId,
    start: round(start),
    duration: round(duration),
    sourceStart: round(sourceStart),
    sourceEnd: round(sourceStart + duration * speed),
    speed,
    reversed: false,
    volume: constant(1),
    muted,
    transform: identityTransform(),
    blendMode: 'normal',
    effects: [],
    transitionIn: null,
    aiDecisionId: null,
  };
}

/**
 * Builds the editable timeline from the decisions: one video track of shots
 * (original audio muted when there is music), one music track, and markers for
 * beats, drops and sections so later edits can snap to them. Effects and
 * transitions are derived from the music each time, so they stay consistent
 * after any review operation.
 */
export function buildTimeline(decisions: EditDecision[], ctx: TimelineContext): Timeline {
  const sorted = [...decisions].sort((a, b) => a.start - b.start);
  const effects = placeEffects(sorted, ctx);
  const hasMusic = ctx.musicMediaId !== null && ctx.music !== null;
  const shots = sorted.map((d, i) => {
    const clip = mediaClip(d.clipId, d.mediaId, d.start, d.end - d.start, d.sourceStart, d.speed, hasMusic);
    clip.effects = effects.get(d.id) ?? [];
    clip.transitionIn = i > 0 ? chooseTransition(sorted[i - 1]!, d, ctx) : null;
    clip.aiDecisionId = d.id;
    return clip;
  });

  const tracks: Timeline['tracks'] = [{ id: 'track-video-1' as TrackId, kind: 'video', name: 'V1 · AI edit', hidden: false, locked: false, muted: false, magnetic: true, clips: shots }];
  const markers: Marker[] = [];
  if (hasMusic) {
    const music = ctx.music as AudioAnalysis;
    tracks.push({
      id: 'track-audio-1' as TrackId,
      kind: 'audio',
      name: 'A1 · Music',
      hidden: false,
      locked: false,
      muted: false,
      clips: [mediaClip('clip-music', ctx.musicMediaId!, 0, ctx.duration, ctx.musicStart, 1, false)],
    });
    const add = (time: number, kind: MarkerKind, label: string | null) => {
      const t = time - ctx.musicStart;
      if (t >= 0 && t <= ctx.duration) markers.push({ time: round(t), kind, label });
    };
    for (const b of music.beats) add(b.time, b.isStrong ? 'strong-beat' : 'beat', null);
    for (const e of music.events) if (e.kind === 'bass-drop') add(e.time, 'bass-drop', 'Drop');
    for (const s of music.sections) add(s.start, 'section', s.kind);
    markers.sort((a, b) => a.time - b.time);
  }
  return { tracks, markers };
}

/** Track ids the planner owns. AI operations rebuild these and leave every other track alone. */
export const AI_TRACK_IDS: ReadonlySet<string> = new Set(['track-video-1', 'track-audio-1']);

/** Effects the planner placed carry their trigger. Anything else was added by the user. */
const isUserEffect = (e: Clip['effects'][number]) => e.params.trigger === undefined;

/**
 * Combines a freshly generated timeline with the one the user has been
 * editing. The AI tracks are replaced. User tracks, user markers and the
 * hidden and muted state of the AI tracks are kept. A shot that survives the
 * operation (same decision, same footage) keeps the look the user gave it:
 * transform, blend mode, filters, adjustments and effects they added.
 */
export function mergeAiTimeline(previous: Timeline, generated: Timeline): Timeline {
  const oldClips = new Map<string, Clip>();
  for (const track of previous.tracks) {
    if (!AI_TRACK_IDS.has(track.id)) continue;
    for (const c of track.clips) if (c.aiDecisionId) oldClips.set(c.aiDecisionId, c);
  }
  const carry = (clip: Clip): Clip => {
    const old = clip.aiDecisionId ? oldClips.get(clip.aiDecisionId) : undefined;
    if (!old || old.kind !== 'media' || clip.kind !== 'media' || old.mediaId !== clip.mediaId || Math.abs(old.sourceStart - clip.sourceStart) > 0.05) return clip;
    const userEffects = old.effects.filter(isUserEffect).filter((e) => !e.range || e.range.end <= clip.duration + 1e-6);
    return { ...clip, transform: old.transform, blendMode: old.blendMode, effects: [...userEffects.filter((e) => e.effectId === 'filter' || e.effectId === 'adjust'), ...clip.effects, ...userEffects.filter((e) => e.effectId !== 'filter' && e.effectId !== 'adjust')] };
  };
  const fresh = new Map(generated.tracks.map((t) => [t.id as string, { ...t, clips: t.clips.map(carry) }]));
  const tracks: Timeline['tracks'] = [];
  for (const track of previous.tracks) {
    const replacement = fresh.get(track.id);
    if (replacement) {
      tracks.push({ ...replacement, hidden: track.hidden, muted: track.muted });
      fresh.delete(track.id);
    } else if (!AI_TRACK_IDS.has(track.id)) {
      tracks.push(track);
    }
  }
  // AI tracks the user did not have yet go underneath (video) or alongside (audio) their tracks.
  const missing = [...fresh.values()];
  const video = missing.filter((t) => t.kind !== 'audio');
  const audio = missing.filter((t) => t.kind === 'audio');
  const markers = [...generated.markers, ...previous.markers.filter((m) => m.kind === 'user')].sort((a, b) => a.time - b.time);
  return { tracks: [...video, ...tracks, ...audio], markers };
}
