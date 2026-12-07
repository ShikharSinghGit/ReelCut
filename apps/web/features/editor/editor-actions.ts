import type { MediaAsset, Timeline, TrackId } from '@reelai/shared-types';
import {
  appendClip,
  clipAt,
  createMediaClip,
  createTrack,
  deleteClip,
  duplicateClip,
  findClip,
  insertClip,
  splitClip,
  timelineDuration,
  type EditContext,
} from '@reelai/timeline-engine';
import type { EditorStore } from '@/stores/editor-store';

/**
 * Editor commands that combine several timeline edits, shared by the toolbar,
 * the library, the inspector and keyboard shortcuts. Each is one undo step.
 */

/** The main track: the first magnetic video track, or the first video track. Created if missing. */
function ensureMainTrack(tl: Timeline, ctx: EditContext): { timeline: Timeline; trackId: TrackId } {
  const main = tl.tracks.find((t) => t.kind === 'video' && t.magnetic) ?? tl.tracks.find((t) => t.kind === 'video');
  if (main) return { timeline: tl, trackId: main.id };
  const created = createTrack(tl, 'video', ctx, { name: 'V1 · Main', magnetic: true });
  // The main track is the lowest layer.
  const track = created.timeline.tracks.find((t) => t.id === created.trackId)!;
  return { timeline: { ...created.timeline, tracks: [track, ...created.timeline.tracks.filter((t) => t !== track)] }, trackId: created.trackId };
}

/** A free track of a kind with room for a clip at [at, at+duration), created if none has room. */
function freeTrackWithRoom(tl: Timeline, kind: 'video' | 'audio', at: number, duration: number, ctx: EditContext): { timeline: Timeline; trackId: TrackId } {
  const fits = tl.tracks.find(
    (t) => t.kind === kind && !t.magnetic && !t.locked && t.clips.every((c) => c.start + c.duration <= at + 1e-6 || c.start >= at + duration - 1e-6),
  );
  if (fits) return { timeline: tl, trackId: fits.id };
  return createTrack(tl, kind, ctx);
}

export function addToMainTrack(store: EditorStore, asset: MediaAsset): void {
  store.getState().apply(`Add ${asset.name}`, (tl, ctx) => {
    const { timeline, trackId } = ensureMainTrack(tl, ctx);
    return appendClip(timeline, trackId, createMediaClip(asset.id, { kind: 'video', durationSec: asset.metadata.durationSec }, ctx), ctx);
  });
}

/** Puts a video above the main track at the playhead, as an overlay (picture-in-picture or B-roll). */
export function addOverlay(store: EditorStore, asset: MediaAsset, at: number): void {
  store.getState().apply(`Add ${asset.name} as overlay`, (tl, ctx) => {
    const clip = createMediaClip(asset.id, { kind: 'video', durationSec: asset.metadata.durationSec }, ctx, { start: at });
    const { timeline, trackId } = freeTrackWithRoom(tl, 'video', at, clip.duration, ctx);
    return insertClip(timeline, trackId, clip, at, ctx);
  });
}

/** Adds audio on its own track at the playhead. */
export function addAudio(store: EditorStore, asset: MediaAsset, at: number): void {
  store.getState().apply(`Add ${asset.name}`, (tl, ctx) => {
    const clip = createMediaClip(asset.id, { kind: 'audio', durationSec: asset.metadata.durationSec }, ctx, { start: at });
    const { timeline, trackId } = freeTrackWithRoom(tl, 'audio', at, clip.duration, ctx);
    return insertClip(timeline, trackId, clip, at, ctx);
  });
}

export function addTrack(store: EditorStore, kind: 'video' | 'audio' | 'effect'): void {
  store.getState().apply(`Add ${kind} track`, (tl, ctx) => createTrack(tl, kind, ctx).timeline);
}

/**
 * Splits the selected clip at the playhead or, with nothing selected (or the
 * playhead outside it), the top visible clip under the playhead.
 */
export function splitAtPlayhead(store: EditorStore, time: number): void {
  const { timeline, selection, apply, select } = store.getState();
  let target = selection.clipId ? findClip(timeline, selection.clipId)?.clip : null;
  if (!target || time <= target.start || time >= target.start + target.duration) {
    target = null;
    for (const track of [...timeline.tracks].reverse()) {
      if (track.locked || track.hidden) continue;
      const c = clipAt(track, time);
      if (c) {
        target = c;
        break;
      }
    }
  }
  if (!target) {
    store.setState({ error: { message: 'There is no clip under the playhead to split.', at: Date.now() } });
    return;
  }
  const id = target.id;
  let right: string | null = null;
  if (apply('Split clip', (tl, ctx) => {
    const r = splitClip(tl, id, time, ctx);
    right = r.rightId;
    return r.timeline;
  }) && right) select(right);
}

export function deleteSelected(store: EditorStore): void {
  const { selection, apply } = store.getState();
  const id = selection.clipId;
  if (id) apply('Delete clip', (tl) => deleteClip(tl, id));
}

export function duplicateSelected(store: EditorStore): void {
  const { selection, apply, select } = store.getState();
  const id = selection.clipId;
  if (!id) return;
  let copy: string | null = null;
  if (apply('Duplicate clip', (tl, ctx) => {
    const r = duplicateClip(tl, id, ctx);
    copy = r.clipId;
    return r.timeline;
  }) && copy) select(copy);
}

export function editDuration(store: EditorStore): number {
  return timelineDuration(store.getState().timeline);
}
