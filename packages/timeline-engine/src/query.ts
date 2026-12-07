import type { Clip, ClipId, MediaClip, Timeline, Track, TrackId, TrackKind } from '@reelai/shared-types';

/** Two times closer than this are the same instant (well under one frame). */
export const TIME_EPSILON = 1e-3;
/** Shortest clip the editor allows. */
export const MIN_CLIP_SEC = 0.1;

export const clipEnd = (c: Clip) => c.start + c.duration;
export const round3 = (v: number) => Math.round(v * 1000) / 1000;
export const isMediaClip = (c: Clip): c is MediaClip => c.kind === 'media';

export interface ClipLocation {
  track: Track;
  trackIndex: number;
  clip: Clip;
  index: number;
}

export function findClip(tl: Timeline, clipId: string): ClipLocation | null {
  for (const [trackIndex, track] of tl.tracks.entries()) {
    const index = track.clips.findIndex((c) => c.id === clipId);
    if (index >= 0) return { track, trackIndex, clip: track.clips[index]!, index };
  }
  return null;
}

export function findTrack(tl: Timeline, trackId: string): Track | null {
  return tl.tracks.find((t) => t.id === trackId) ?? null;
}

/** The clip covering time t on a track (start inclusive, end exclusive). */
export function clipAt(track: Track, t: number): Clip | null {
  for (const c of track.clips) {
    if (t >= c.start - 1e-9 && t < clipEnd(c) - 1e-9) return c;
    if (c.start > t) break;
  }
  return null;
}

export function trackEnd(track: Track): number {
  const last = track.clips[track.clips.length - 1];
  return last ? clipEnd(last) : 0;
}

/** Length of the edit: the end of the last clip on any track. */
export function timelineDuration(tl: Timeline): number {
  return tl.tracks.reduce((m, t) => Math.max(m, trackEnd(t)), 0);
}

/** The clip right before this one on its track, if it ends where this one starts. */
export function adjacentPrevious(track: Track, clip: Clip): Clip | null {
  const index = track.clips.indexOf(clip);
  const prev = index > 0 ? track.clips[index - 1]! : null;
  return prev && Math.abs(clipEnd(prev) - clip.start) < TIME_EPSILON ? prev : null;
}

/** Which track kinds can hold a clip. */
export function acceptsClip(kind: TrackKind, clip: Clip, mediaKind: 'video' | 'audio' | null): boolean {
  if (clip.kind === 'adjustment') return kind === 'effect';
  if (clip.kind === 'media') return mediaKind === 'audio' ? kind === 'audio' : kind === 'video' || kind === 'overlay';
  return kind === 'text' || kind === 'overlay';
}

export function trackById(tl: Timeline, id: TrackId | string): Track | undefined {
  return tl.tracks.find((t) => t.id === id);
}

export function allClipIds(tl: Timeline): Set<ClipId> {
  return new Set(tl.tracks.flatMap((t) => t.clips.map((c) => c.id)));
}
