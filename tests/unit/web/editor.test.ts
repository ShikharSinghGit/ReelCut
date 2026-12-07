import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, type MediaAsset, type MediaId, type ProjectId, type Timeline } from '@reelai/shared-types';
import { deleteClip, findClip, timelineDuration } from '@reelai/timeline-engine';
import { Autosaver, type SaveState } from '@/lib/editor/autosave';
import { createEditorStore } from '@/stores/editor-store';
import { addAudio, addOverlay, addToMainTrack, deleteSelected, duplicateSelected, splitAtPlayhead } from '@/features/editor/editor-actions';

function asset(id: string, kind: 'video' | 'audio', durationSec: number): MediaAsset {
  return {
    id: id as MediaId, projectId: 'p' as ProjectId, kind, name: `${id}.${kind === 'video' ? 'mp4' : 'wav'}`, mimeType: '', sizeBytes: 1, lastModified: 0, importedAt: 0,
    metadata: kind === 'video'
      ? { kind: 'video', container: 'mp4', durationSec, width: 1920, height: 1080, rotation: 0, fps: 30, codec: 'avc', bitrate: null, decodable: true, audio: null }
      : { kind: 'audio', container: 'wav', durationSec, codec: 'pcm', sampleRate: 44100, channels: 2, bitrate: null },
    blobLocation: 'opfs', thumbnailKey: null,
  };
}

const media = [asset('a', 'video', 4), asset('b', 'video', 3), asset('song', 'audio', 30)];
const empty: Timeline = { tracks: [], markers: [] };

describe('Autosaver', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('saves once after a burst of changes, with the latest timeline and the edit count', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const states: SaveState['status'][] = [];
    const saver = new Autosaver(save, (s) => states.push(s.status), 100);
    const t1 = { ...empty, markers: [] };
    const t2 = { ...empty, markers: [] };
    saver.schedule(t1);
    saver.schedule(t2);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(150);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toBe(t2);
    expect(save.mock.calls[0]![1]).toBe(2);
    expect(states.at(-1)).toBe('saved');
  });

  it('never runs two saves at once', async () => {
    let release: () => void = () => undefined;
    let active = 0;
    let maxActive = 0;
    const save = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise<void>((r) => (release = r));
      active -= 1;
    });
    const saver = new Autosaver(save, () => undefined, 10);
    saver.schedule(empty);
    await vi.advanceTimersByTimeAsync(20);
    saver.schedule({ ...empty });
    await vi.advanceTimersByTimeAsync(20);
    expect(maxActive).toBe(1);
    release();
    await vi.advanceTimersByTimeAsync(20);
    release();
    await vi.advanceTimersByTimeAsync(20);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('keeps an edit that failed to save, and retries it', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('disk full')).mockResolvedValue(undefined);
    const states: SaveState[] = [];
    const saver = new Autosaver(save, (s) => states.push(s), 10);
    saver.schedule(empty);
    await vi.advanceTimersByTimeAsync(20);
    expect(states.at(-1)).toMatchObject({ status: 'error', message: 'disk full' });
    expect(saver.hasUnsaved).toBe(true);
    saver.retry();
    await vi.advanceTimersByTimeAsync(20);
    expect(save).toHaveBeenCalledTimes(2);
    expect(states.at(-1)!.status).toBe('saved');
  });

  it('stops on a conflict so the other copy is not overwritten', async () => {
    const save = vi.fn().mockRejectedValue(new AppError('conflict', 'Changed in another tab.'));
    const states: SaveState[] = [];
    const saver = new Autosaver(save, (s) => states.push(s), 10);
    saver.schedule(empty);
    await vi.advanceTimersByTimeAsync(20);
    expect(states.at(-1)).toMatchObject({ status: 'conflict' });
    saver.schedule(empty);
    await vi.advanceTimersByTimeAsync(20);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('flush saves immediately', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const saver = new Autosaver(save, () => undefined, 10_000);
    saver.schedule(empty);
    await saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('editor store and actions', () => {
  const make = () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const store = createEditorStore({ timeline: empty, media, save, autosaveDelayMs: 5 });
    return { store, save };
  };

  it('adding a clip creates a magnetic main track at the bottom', () => {
    const { store } = make();
    addToMainTrack(store, media[0]!);
    addToMainTrack(store, media[1]!);
    const tl = store.getState().timeline;
    expect(tl.tracks).toHaveLength(1);
    expect(tl.tracks[0]).toMatchObject({ kind: 'video', magnetic: true });
    expect(tl.tracks[0]!.clips.map((c) => [c.start, c.duration])).toEqual([[0, 4], [4, 3]]);
  });

  it('overlays and audio go on free tracks, reusing one with room', () => {
    const { store } = make();
    addToMainTrack(store, media[0]!);
    addOverlay(store, media[1]!, 0.5);
    addOverlay(store, media[1]!, 3.5);
    addAudio(store, media[2]!, 0);
    const tl = store.getState().timeline;
    expect(tl.tracks.map((t) => t.kind)).toEqual(['video', 'video', 'audio']);
    expect(tl.tracks[1]!.clips.map((c) => c.start)).toEqual([0.5, 3.5]);
  });

  it('undo and redo move through history and report labels', () => {
    const { store } = make();
    addToMainTrack(store, media[0]!);
    expect(store.getState()).toMatchObject({ canUndo: true, canRedo: false, undoLabel: 'Add a.mp4' });
    store.getState().undo();
    expect(store.getState().timeline.tracks).toHaveLength(0);
    expect(store.getState()).toMatchObject({ canUndo: false, canRedo: true, redoLabel: 'Add a.mp4' });
    store.getState().redo();
    expect(store.getState().timeline.tracks).toHaveLength(1);
  });

  it('split at the playhead splits the selected clip and selects the right part', () => {
    const { store } = make();
    addToMainTrack(store, media[0]!);
    const first = store.getState().timeline.tracks[0]!.clips[0]!.id;
    store.getState().select(first);
    splitAtPlayhead(store, 1.5);
    const { timeline, selection } = store.getState();
    expect(timeline.tracks[0]!.clips).toHaveLength(2);
    expect(selection.clipId).toBe(timeline.tracks[0]!.clips[1]!.id);
  });

  it('split with nothing under the playhead reports an error and changes nothing', () => {
    const { store } = make();
    addToMainTrack(store, media[0]!);
    const before = store.getState().timeline;
    splitAtPlayhead(store, 99);
    expect(store.getState().timeline).toBe(before);
    expect(store.getState().error?.message).toMatch(/no clip under the playhead/);
  });

  it('an invalid edit records the error and leaves history alone', () => {
    const { store } = make();
    addToMainTrack(store, media[0]!);
    const ok = store.getState().apply('Bad', (tl) => deleteClip(tl, 'missing'));
    expect(ok).toBe(false);
    expect(store.getState().error?.message).toMatch(/no longer on the timeline/);
    expect(store.getState().undoLabel).toBe('Add a.mp4');
  });

  it('duplicate selects the copy; delete clears a selection whose clip is gone', () => {
    const { store } = make();
    addToMainTrack(store, media[0]!);
    store.getState().select(store.getState().timeline.tracks[0]!.clips[0]!.id);
    duplicateSelected(store);
    const copy = store.getState().selection.clipId!;
    expect(store.getState().timeline.tracks[0]!.clips[1]!.id).toBe(copy);
    expect(timelineDuration(store.getState().timeline)).toBe(8);
    deleteSelected(store);
    expect(findClip(store.getState().timeline, copy)).toBeNull();
    expect(store.getState().selection.clipId).toBeNull();
  });

  it('merges a slider drag into one undo step', () => {
    const { store } = make();
    addToMainTrack(store, media[0]!);
    const id = store.getState().timeline.tracks[0]!.clips[0]!.id;
    for (const v of [1.1, 1.2, 1.3]) {
      store.getState().apply('Change scale', (tl) => ({ ...tl, tracks: tl.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => (c.id === id ? { ...c, transform: { ...c.transform, scale: { value: v, keyframes: [] } } } : c)) })) }), `${id}:scale`);
    }
    store.getState().undo();
    expect(store.getState().timeline.tracks[0]!.clips[0]!.transform.scale.value).toBe(1);
  });

  it('autosaves edits', async () => {
    const { store, save } = make();
    addToMainTrack(store, media[0]!);
    await store.getState().flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toBe(store.getState().timeline);
    expect(store.getState().save.status).toBe('saved');
  });

  it('repairs a damaged timeline on open and drops clips with unknown media', () => {
    const damaged = {
      tracks: [{ id: 't', kind: 'video', name: 'V', hidden: false, locked: false, muted: false, clips: [{ id: 'x', kind: 'media', mediaId: 'gone', start: 0, duration: 1 }] }],
      markers: [],
    } as unknown as Timeline;
    const store = createEditorStore({ timeline: damaged, media, save: vi.fn() });
    expect(store.getState().timeline.tracks[0]!.clips).toHaveLength(0);
    expect(store.getState().repairs.length).toBeGreaterThan(0);
  });
});
