import { describe, expect, it } from 'vitest';
import { valueAt } from '@reelai/animation-engine';
import { constant, type Clip, type MediaClip, type MediaId, type Timeline, type TrackId } from '@reelai/shared-types';
import { effectDefinition, filterPreset, REEL_TEMPLATES, reelTemplate, TEXT_PRESETS, transitionDefinition } from '@reelai/effects-library';
import {
  addEffect,
  appendClip,
  applyReelTemplate,
  createStickerClip,
  duckUnder,
  holdOf,
  maxTransitionSec,
  setSticker,
  setTransitionsOnCuts,
  setVolumeFades,
  volumeFades,
  clipAdjustments,
  clipAt,
  clipFilter,
  createMediaClip,
  createTrack,
  deleteClip,
  duplicateClip,
  findClip,
  History,
  insertClip,
  moveClip,
  nearestFreeStart,
  reorderClip,
  repairTimeline,
  setAdjustments,
  setClipProperty,
  setClipSpeed,
  setFilter,
  setGlobalFilter,
  setTransition,
  snapClipStart,
  snapPoints,
  snapTime,
  splitClip,
  timelineDuration,
  toggleClipKeyframe,
  trimClip,
  updateEffect,
  updateTrack,
  validateTimeline,
  type EditContext,
} from '@reelai/timeline-engine';

function context(): EditContext {
  let n = 0;
  const media: Record<string, { kind: 'video' | 'audio'; durationSec: number }> = {
    a: { kind: 'video', durationSec: 10 },
    b: { kind: 'video', durationSec: 10 },
    c: { kind: 'video', durationSec: 4 },
    song: { kind: 'audio', durationSec: 60 },
  };
  return { media: (id) => media[id] ?? null, newId: () => `id${++n}` };
}

/** V1 magnetic: a[0-3] b[3-5] c[5-9]; V2 free: a[2-4]; A1: song[0-9]. */
function fixture(ctx = context()): Timeline {
  let tl: Timeline = { tracks: [], markers: [{ time: 2.5, kind: 'strong-beat', label: null }, { time: 4, kind: 'bass-drop', label: 'Drop' }] };
  const v1 = createTrack(tl, 'video', ctx, { name: 'V1', magnetic: true });
  tl = v1.timeline;
  for (const [id, dur] of [['a', 3], ['b', 2], ['c', 4]] as const) {
    tl = appendClip(tl, v1.trackId, { ...createMediaClip(id as MediaId, ctx.media(id as MediaId)!, ctx, { duration: dur }), id: `clip-${id}` } as Clip, ctx);
  }
  const v2 = createTrack(tl, 'video', ctx, { name: 'V2' });
  tl = insertClip(v2.timeline, v2.trackId, { ...createMediaClip('a' as MediaId, ctx.media('a' as MediaId)!, ctx, { duration: 2, sourceStart: 5 }), id: 'clip-overlay' } as Clip, 2, ctx);
  const a1 = createTrack(tl, 'audio', ctx, { name: 'A1' });
  tl = insertClip(a1.timeline, a1.trackId, { ...createMediaClip('song' as MediaId, ctx.media('song' as MediaId)!, ctx, { duration: 9 }), id: 'clip-song' } as Clip, 0, ctx);
  return tl;
}

const media = (tl: Timeline, id: string) => findClip(tl, id)!.clip as MediaClip;
const starts = (tl: Timeline, track = 0) => tl.tracks[track]!.clips.map((c) => [c.id, c.start, c.duration]);

describe('timeline structure', () => {
  it('builds a valid timeline, magnetic track packed', () => {
    const tl = fixture();
    expect(validateTimeline(tl)).toEqual([]);
    expect(starts(tl)).toEqual([['clip-a', 0, 3], ['clip-b', 3, 2], ['clip-c', 5, 4]]);
    expect(timelineDuration(tl)).toBe(9);
    expect(clipAt(tl.tracks[0]!, 3)!.id).toBe('clip-b');
    expect(clipAt(tl.tracks[0]!, 9)).toBeNull();
  });

  it('never mutates its input', () => {
    const tl = fixture();
    const before = JSON.stringify(tl);
    const ctx = context();
    trimClip(tl, 'clip-b', 'end', 4.5, ctx);
    splitClip(tl, 'clip-c', 6, ctx);
    moveClip(tl, 'clip-a', tl.tracks[0]!.id, 8, ctx);
    setClipSpeed(tl, 'clip-a', 2);
    setFilter(tl, 'clip-a', 'mono', 1, ctx);
    expect(JSON.stringify(tl)).toBe(before);
  });

  it('shares unchanged tracks between versions', () => {
    const tl = fixture();
    const next = trimClip(tl, 'clip-overlay', 'end', 3.5, context());
    expect(next.tracks[0]).toBe(tl.tracks[0]);
    expect(next.tracks[1]).not.toBe(tl.tracks[1]);
  });

  it('puts effect tracks on top and other new tracks below them', () => {
    const ctx = context();
    let tl = fixture(ctx);
    tl = createTrack(tl, 'effect', ctx).timeline;
    tl = createTrack(tl, 'overlay', ctx).timeline;
    expect(tl.tracks.map((t) => t.kind)).toEqual(['video', 'video', 'audio', 'overlay', 'effect']);
  });
});

describe('trim', () => {
  it('trimming the end of a magnetic clip ripples the clips after it', () => {
    const tl = trimClip(fixture(), 'clip-b', 'end', 4, context());
    expect(starts(tl)).toEqual([['clip-a', 0, 3], ['clip-b', 3, 1], ['clip-c', 4, 4]]);
    expect(media(tl, 'clip-b').sourceEnd).toBe(1);
    expect(validateTimeline(tl)).toEqual([]);
  });

  it('trimming the start moves the source in-point and keeps the slot on a magnetic track', () => {
    const tl = trimClip(fixture(), 'clip-b', 'start', 4, context());
    expect(starts(tl)).toEqual([['clip-a', 0, 3], ['clip-b', 3, 1], ['clip-c', 4, 4]]);
    expect(media(tl, 'clip-b').sourceStart).toBe(1);
  });

  it('cannot extend past the source media, or shorter than 0.1 s', () => {
    const ctx = context();
    const long = trimClip(fixture(), 'clip-c', 'end', 100, ctx);
    expect(media(long, 'clip-c').duration).toBe(4);
    const short = trimClip(fixture(), 'clip-c', 'end', 5, ctx);
    expect(media(short, 'clip-c').duration).toBeCloseTo(0.1);
  });

  it('extending the start on a magnetic track uses earlier footage and pushes later clips', () => {
    const ctx = context();
    let tl = trimClip(fixture(), 'clip-b', 'start', 4, ctx); // source in-point now 1
    tl = trimClip(tl, 'clip-b', 'start', 2, ctx); // try to extend 2 s earlier, only 1 s of footage exists
    expect(media(tl, 'clip-b').sourceStart).toBe(0);
    expect(starts(tl)).toEqual([['clip-a', 0, 3], ['clip-b', 3, 2], ['clip-c', 5, 4]]);
  });

  it('on a free track a trim stops at the neighbouring clip', () => {
    const ctx = context();
    let tl = fixture(ctx);
    const v2 = tl.tracks[1]!.id;
    tl = insertClip(tl, v2, { ...createMediaClip('b' as MediaId, ctx.media('b' as MediaId)!, ctx, { duration: 1 }), id: 'clip-x' } as Clip, 5, ctx);
    tl = trimClip(tl, 'clip-overlay', 'end', 9, ctx);
    expect(media(tl, 'clip-overlay').duration).toBe(3);
    expect(validateTimeline(tl)).toEqual([]);
  });

  it('keeps effects and keyframes lined up with the footage', () => {
    const ctx = context();
    let tl = addEffect(fixture(ctx), 'clip-a', 'flash', ctx, { at: 2 }).timeline;
    tl = toggleClipKeyframe(setClipProperty(tl, 'clip-a', 'opacity', 0.2, 0), 'clip-a', 'opacity', 0);
    tl = setClipProperty(toggleClipKeyframe(tl, 'clip-a', 'opacity', 2), 'clip-a', 'opacity', 1, 2);
    tl = trimClip(tl, 'clip-a', 'start', 1, ctx);
    const a = media(tl, 'clip-a');
    expect(a.effects[0]!.range).toEqual({ start: 1, end: 1.15 });
    expect(valueAt(a.transform.opacity, 1)).toBeCloseTo(1);
    expect(valueAt(a.transform.opacity, 0)).toBeGreaterThan(0.2);
  });
});

describe('split, delete, duplicate', () => {
  it('split makes two clips that play the same footage back to back', () => {
    const { timeline: tl, rightId } = splitClip(fixture(), 'clip-c', 6.5, context());
    const left = media(tl, 'clip-c');
    const right = media(tl, rightId);
    expect([left.start, left.duration, left.sourceStart, left.sourceEnd]).toEqual([5, 1.5, 0, 1.5]);
    expect([right.start, right.duration, right.sourceStart, right.sourceEnd]).toEqual([6.5, 2.5, 1.5, 4]);
    expect(validateTimeline(tl)).toEqual([]);
  });

  it('split shares a whole-clip effect and divides a ranged one', () => {
    const ctx = context();
    let tl = setFilter(fixture(ctx), 'clip-c', 'mono', 1, ctx);
    tl = addEffect(tl, 'clip-c', 'flash', ctx, { at: 6 }).timeline;
    const { timeline, rightId } = splitClip(tl, 'clip-c', 7, ctx);
    expect(media(timeline, 'clip-c').effects.map((e) => e.effectId)).toEqual(['filter', 'flash']);
    expect(media(timeline, rightId).effects.map((e) => e.effectId)).toEqual(['filter']);
  });

  it('refuses to split at or near an edge', () => {
    expect(() => splitClip(fixture(), 'clip-c', 5.05, context())).toThrow(/inside the clip/);
  });

  it('deleting from a magnetic track closes the gap', () => {
    const tl = deleteClip(fixture(), 'clip-a');
    expect(starts(tl)).toEqual([['clip-b', 0, 2], ['clip-c', 2, 4]]);
  });

  it('duplicate inserts a copy with new ids right after the original', () => {
    const ctx = context();
    let tl = addEffect(fixture(ctx), 'clip-b', 'flash', ctx).timeline;
    const { timeline, clipId } = duplicateClip(tl, 'clip-b', ctx);
    tl = timeline;
    expect(starts(tl).map((s) => s[0])).toEqual(['clip-a', 'clip-b', clipId, 'clip-c']);
    expect(media(tl, clipId).effects[0]!.id).not.toBe(media(tl, 'clip-b').effects[0]!.id);
  });
});

describe('move and reorder', () => {
  it('dragging on a magnetic track reorders by where the clip is dropped', () => {
    const tl = fixture();
    const moved = moveClip(tl, 'clip-a', tl.tracks[0]!.id, 7.5, context());
    expect(starts(moved).map((s) => s[0])).toEqual(['clip-b', 'clip-c', 'clip-a']);
    expect(validateTimeline(moved)).toEqual([]);
    // A long clip dragged to time 0 goes first.
    expect(starts(moveClip(tl, 'clip-c', tl.tracks[0]!.id, 0, context())).map((s) => s[0])).toEqual(['clip-c', 'clip-a', 'clip-b']);
  });

  it('on a free track a clip goes to the nearest gap it fits', () => {
    const ctx = context();
    let tl = fixture(ctx);
    const v2 = tl.tracks[1]!.id;
    tl = insertClip(tl, v2, { ...createMediaClip('b' as MediaId, ctx.media('b' as MediaId)!, ctx, { duration: 2 }), id: 'clip-x' } as Clip, 6, ctx);
    // Try to drop the overlay on top of clip-x: it lands right before or after it.
    tl = moveClip(tl, 'clip-overlay', v2, 6.5, ctx);
    const o = media(tl, 'clip-overlay');
    expect(o.start === 4 || o.start === 8).toBe(true);
    expect(validateTimeline(tl)).toEqual([]);
  });

  it('moves a clip between tracks and refuses incompatible tracks', () => {
    const ctx = context();
    const tl = fixture(ctx);
    const moved = moveClip(tl, 'clip-b', tl.tracks[1]!.id, 6, ctx);
    expect(findClip(moved, 'clip-b')!.track.id).toBe(tl.tracks[1]!.id);
    expect(starts(moved).map((s) => s[0])).toEqual(['clip-a', 'clip-c']);
    expect(() => moveClip(tl, 'clip-b', tl.tracks[2]!.id, 0, ctx)).toThrow(/cannot go on audio track/);
    expect(() => moveClip(tl, 'clip-song', tl.tracks[0]!.id, 0, ctx)).toThrow();
  });

  it('reorders by index on a magnetic track only', () => {
    const tl = fixture();
    expect(starts(reorderClip(tl, 'clip-a', 2)).map((s) => s[0])).toEqual(['clip-b', 'clip-c', 'clip-a']);
    expect(starts(reorderClip(tl, 'clip-c', -5)).map((s) => s[0])).toEqual(['clip-c', 'clip-a', 'clip-b']);
    expect(() => reorderClip(tl, 'clip-overlay', 0)).toThrow(/main track/);
  });

  it('nearestFreeStart picks the closest fitting gap', () => {
    const clips = fixture().tracks[0]!.clips;
    expect(nearestFreeStart(clips, 1, 4)).toBe(9);
    expect(nearestFreeStart([], 1, 3)).toBe(3);
  });

  it('locked tracks cannot be edited', () => {
    const tl = updateTrack(fixture(), fixture().tracks[0]!.id, { locked: true });
    expect(() => deleteClip(tl, 'clip-a')).toThrow(/locked/);
  });
});

describe('speed', () => {
  it('doubling speed halves the length and ripples the magnetic track', () => {
    const tl = setClipSpeed(fixture(), 'clip-a', 2);
    const a = media(tl, 'clip-a');
    expect([a.duration, a.sourceStart, a.sourceEnd, a.speed]).toEqual([1.5, 0, 3, 2]);
    expect(media(tl, 'clip-b').start).toBe(1.5);
    expect(validateTimeline(tl)).toEqual([]);
  });

  it('is limited to 0.25x to 4x', () => {
    expect(media(setClipSpeed(fixture(), 'clip-a', 100), 'clip-a').speed).toBe(4);
    expect(media(setClipSpeed(fixture(), 'clip-a', 0), 'clip-a').speed).toBe(0.25);
  });
});

describe('filters, adjustments, effects, transitions', () => {
  it('a clip has one filter, which can be replaced and removed', () => {
    const ctx = context();
    let tl = setFilter(fixture(ctx), 'clip-a', 'mono', 0.8, ctx);
    tl = setFilter(tl, 'clip-a', 'golden-hour', 0.5, ctx);
    expect(clipFilter(media(tl, 'clip-a'))).toMatchObject({ presetId: 'golden-hour', amount: 0.5 });
    expect(media(tl, 'clip-a').effects).toHaveLength(1);
    tl = setFilter(tl, 'clip-a', null, 0, ctx);
    expect(clipFilter(media(tl, 'clip-a'))).toBeNull();
  });

  it('adjustments merge into one effect and zero values are dropped', () => {
    const ctx = context();
    let tl = setAdjustments(fixture(ctx), 'clip-a', { exposure: 0.5 }, ctx);
    tl = setAdjustments(tl, 'clip-a', { contrast: 0.2 }, ctx);
    expect(clipAdjustments(media(tl, 'clip-a'))).toEqual({ exposure: 0.5, contrast: 0.2 });
    tl = setAdjustments(tl, 'clip-a', { exposure: 0, contrast: 0 }, ctx);
    expect(media(tl, 'clip-a').effects).toHaveLength(0);
  });

  it('effects are added at the playhead with their default length, and can be edited', () => {
    const ctx = context();
    const { timeline, effectInstanceId } = addEffect(fixture(ctx), 'clip-c', 'punch-zoom', ctx, { at: 6 });
    expect(media(timeline, 'clip-c').effects[0]!.range).toEqual({ start: 1, end: 1.35 });
    const tl = updateEffect(timeline, 'clip-c', effectInstanceId, { intensity: 0.3, enabled: false });
    expect(media(tl, 'clip-c').effects[0]).toMatchObject({ enabled: false, intensity: constant(0.3) });
    expect(() => addEffect(fixture(ctx), 'clip-c', 'nope', ctx)).toThrow(/not available/);
  });

  it('transitions need an adjacent clip before, and are capped at 80% of their clip', () => {
    const tl = setTransition(fixture(), 'clip-b', 'cross-dissolve', 5);
    expect(media(tl, 'clip-b').transitionIn).toMatchObject({ transitionId: 'cross-dissolve', durationSec: 1.6 });
    expect(() => setTransition(fixture(), 'clip-a', 'cross-dissolve')).toThrow(/directly before/);
    expect(() => setTransition(fixture(), 'clip-overlay', 'zoom')).toThrow(/directly before/);
  });

  it('a transition is dropped when its clip loses its neighbour, and shortened when clips shrink', () => {
    const ctx = context();
    let tl = setTransition(fixture(ctx), 'clip-c', 'cross-dissolve', 0.9);
    tl = trimClip(tl, 'clip-c', 'end', 5.5, ctx);
    expect(media(tl, 'clip-c').transitionIn!.durationSec).toBeCloseTo(0.4);
    tl = moveClip(tl, 'clip-c', tl.tracks[0]!.id, 0, ctx);
    expect(media(tl, 'clip-c').transitionIn).toBeNull();
  });

  it('a transition can pause between clips; the pause fits inside its length and is kept on later edits', () => {
    let tl = setTransition(fixture(), 'clip-c', 'fade-black', 0.6, { holdSec: 1 });
    expect(media(tl, 'clip-c').transitionIn).toMatchObject({ durationSec: 1.2, params: { holdSec: 1 } });
    expect(holdOf(media(tl, 'clip-c').transitionIn)).toBe(1);
    tl = setTransition(tl, 'clip-c', 'fade-black', 2);
    expect(holdOf(media(tl, 'clip-c').transitionIn)).toBe(1);
    tl = setTransition(tl, 'clip-c', 'fade-black', undefined, { holdSec: 0 });
    expect(media(tl, 'clip-c').transitionIn!.params).toEqual({});
    expect(maxTransitionSec({ duration: 20 })).toBe(5);
  });

  it('sets one transition, length and pause on every cut', () => {
    const tl = setTransitionsOnCuts(fixture(), fixture().tracks[0]!.id, 'zoom', 0.8, { holdSec: 0.2 });
    for (const id of ['clip-b', 'clip-c']) expect(media(tl, id).transitionIn).toMatchObject({ transitionId: 'zoom', durationSec: 0.8, params: { holdSec: 0.2 } });
    expect(media(tl, 'clip-a').transitionIn).toBeNull();
  });

  it('fades a clip in and out with volume keyframes, and reads the fades back', () => {
    let tl = setVolumeFades(fixture(), 'clip-song', 1, 2);
    const song = media(tl, 'clip-song');
    expect(song.volume.keyframes.map((k) => [k.time, k.value])).toEqual([[0, 0], [1, 1], [7, 1], [9, 0]]);
    expect(volumeFades(song)).toEqual({ fadeIn: 1, fadeOut: 2 });
    tl = setVolumeFades(tl, 'clip-song', 0, 0);
    expect(media(tl, 'clip-song').volume).toEqual({ value: 1, keyframes: [] });
  });

  it('ducks music under a voice track and restores it', () => {
    const ctx = context();
    const voice = createTrack(fixture(ctx), 'audio', ctx, { name: 'Voiceover' });
    let tl = insertClip(voice.timeline, voice.trackId, { ...createMediaClip('song' as MediaId, ctx.media('song' as MediaId)!, ctx, { duration: 2, start: 3 }), id: 'clip-voice' } as Clip, 3, ctx);
    tl = duckUnder(tl, voice.trackId, 0.25, 0.25);
    const keys = media(tl, 'clip-song').volume.keyframes.map((k) => [k.time, k.value]);
    expect(keys).toEqual([[0, 1], [2.75, 1], [3, 0.25], [5, 0.25], [5.25, 1], [9, 1]]);
    expect(media(tl, 'clip-voice').volume.keyframes).toEqual([]);
    tl = duckUnder(tl, voice.trackId, 1);
    expect(media(tl, 'clip-song').volume.keyframes).toEqual([]);
  });

  it('a reel template rebuilds the main track from the clips, with transitions, effects, titles and a look', () => {
    const ctx = context();
    const template = reelTemplate('before-after')!;
    const sources = [{ mediaId: 'a' as MediaId, durationSec: 10 }, { mediaId: 'b' as MediaId, durationSec: 10 }];
    let tl = applyReelTemplate(fixture(ctx), template, sources, { width: 1080, height: 1920 }, ctx, { muteClipAudio: true });
    const main = tl.tracks[0]!;
    expect(main.clips.map((c) => [c.kind === 'media' && c.mediaId, c.start, c.duration])).toEqual([['a', 0, 2.5], ['b', 2.5, 3]]);
    expect(main.clips.every((c) => c.kind === 'media' && c.muted)).toBe(true);
    expect(main.clips[1]!.transitionIn).toMatchObject({ transitionId: 'flash-cut', durationSec: 0.3 });
    expect(main.clips[0]!.effects.map((e) => e.effectId)).toEqual(['black-white']);
    const titles = tl.tracks.filter((t) => t.kind === 'text').flatMap((t) => t.clips);
    expect(titles.map((c) => c.kind === 'text' && [c.text, c.start])).toEqual([['Before', 0], ['After', 2.5]]);
    // The music and the overlay stay; applying another template replaces the first one's titles.
    expect(tl.tracks.some((t) => t.clips.some((c) => c.id === 'clip-song'))).toBe(true);
    tl = applyReelTemplate(tl, reelTemplate('cinematic-story')!, sources, { width: 1080, height: 1920 }, ctx);
    expect(tl.tracks.filter((t) => t.kind === 'text').flatMap((t) => t.clips).map((c) => c.kind === 'text' && c.text)).toEqual(['Chapter one']);
    expect(clipFilter(tl.tracks.find((t) => t.kind === 'effect')!.clips[0]!)!.presetId).toBe('teal-and-orange');
    expect(() => applyReelTemplate(fixture(ctx), template, [], { width: 1080, height: 1920 }, ctx)).toThrow(/at least one video/);
  });

  it('every reel template uses existing effects, transitions, text presets and filters', () => {
    for (const t of REEL_TEMPLATES) {
      if (t.filterPresetId) expect(filterPreset(t.filterPresetId), t.id).not.toBeNull();
      for (const slot of t.slots) {
        if (slot.transition) expect(transitionDefinition(slot.transition), `${t.id} ${slot.transition}`).not.toBeNull();
        for (const e of slot.effects ?? []) expect(effectDefinition(e), `${t.id} ${e}`).not.toBeNull();
        if (slot.text) expect(TEXT_PRESETS.some((p) => p.id === slot.text!.presetId), `${t.id} ${slot.text.presetId}`).toBe(true);
      }
    }
  });

  it('sticker clips go on overlay tracks and swap their artwork', () => {
    const ctx = context();
    const over = createTrack(fixture(ctx), 'overlay', ctx, { name: 'Stickers' });
    let tl = insertClip(over.timeline, over.trackId, { ...createStickerClip('heart', 1, 3, ctx, { scale: 1.5 }), id: 'clip-st' } as Clip, 1, ctx);
    tl = setSticker(tl, 'clip-st', 'star');
    const st = findClip(tl, 'clip-st')!.clip;
    expect(st).toMatchObject({ kind: 'sticker', stickerId: 'star', start: 1, duration: 3 });
    expect(st.transform.scale.value).toBe(1.5);
  });

  it('a global filter goes on an adjustment clip spanning the edit', () => {
    const ctx = context();
    let tl = setGlobalFilter(fixture(ctx), 'teal-and-orange', 0.7, 9, ctx);
    const fx = tl.tracks.find((t) => t.kind === 'effect')!;
    expect(tl.tracks.at(-1)).toBe(fx);
    expect(fx.clips[0]).toMatchObject({ kind: 'adjustment', start: 0, duration: 9 });
    tl = setGlobalFilter(tl, 'mono', 1, 12, ctx);
    const again = tl.tracks.filter((t) => t.kind === 'effect');
    expect(again).toHaveLength(1);
    expect(again[0]!.clips[0]!.duration).toBe(12);
    expect(clipFilter(again[0]!.clips[0]!)!.presetId).toBe('mono');
  });

  it('animated properties update the keyframe at the time; constant ones change everywhere', () => {
    let tl = setClipProperty(fixture(), 'clip-a', 'scale', 1.5, 1);
    expect(media(tl, 'clip-a').transform.scale).toEqual(constant(1.5));
    tl = toggleClipKeyframe(tl, 'clip-a', 'scale', 0);
    tl = setClipProperty(tl, 'clip-a', 'scale', 2, 2);
    const s = media(tl, 'clip-a').transform.scale;
    expect(s.keyframes).toHaveLength(2);
    expect(valueAt(s, 1)).toBeGreaterThan(1.5);
    expect(valueAt(s, 1)).toBeLessThan(2);
    expect(media(setClipProperty(tl, 'clip-a', 'opacity', 7), 'clip-a').transform.opacity.value).toBe(1);
  });
});

describe('snapping', () => {
  it('collects clip edges, markers and the playhead, without the dragged clip', () => {
    const points = snapPoints(fixture(), { playhead: 7.3, excludeClipId: 'clip-b' });
    expect(points).toContain(2.5);
    expect(points).toContain(7.3);
    expect(points).toContain(5);
    expect(points).toEqual([...points].sort((a, b) => a - b));
  });

  it('snaps within the threshold only', () => {
    expect(snapTime(2.45, [2.5], 0.1)).toEqual({ time: 2.5, target: 2.5 });
    expect(snapTime(2.2, [2.5], 0.1)).toEqual({ time: 2.2, target: null });
  });

  it('snaps a dragged clip by whichever edge is closer', () => {
    expect(snapClipStart(1.05, 2, [1, 3.02], 0.1)).toEqual({ start: 1.02, target: 3.02 });
  });
});

describe('history', () => {
  it('undoes and redoes, and a new change clears redo', () => {
    const h = new History('a');
    h.push('b', 'B');
    h.push('c', 'C');
    expect(h.undoLabel).toBe('C');
    expect(h.undo()).toBe('b');
    expect(h.redoLabel).toBe('C');
    expect(h.redo()).toBe('c');
    h.undo();
    h.push('d', 'D');
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBe('b');
    expect(h.undo()).toBe('a');
    expect(h.undo()).toBeNull();
  });

  it('merges quick changes with the same key into one step', () => {
    let now = 0;
    const h = new History(0, { now: () => now });
    h.push(1, 'Scale', 'scale');
    for (let i = 2; i < 10; i++) {
      now += 100;
      h.push(i, 'Scale', 'scale');
    }
    expect(h.present).toBe(9);
    expect(h.undo()).toBe(0);
    now += 100;
    h.push(1, 'Scale', 'scale');
    now += 5000;
    h.push(2, 'Scale', 'scale');
    expect(h.undo()).toBe(1);
  });

  it('a sealed step does not merge with the next', () => {
    const h = new History(0, { now: () => 0 });
    h.push(1, 'x', 'k');
    h.seal();
    h.push(2, 'x', 'k');
    expect(h.undo()).toBe(1);
  });

  it('keeps at most the limit', () => {
    const h = new History(0, { limit: 3 });
    for (let i = 1; i <= 10; i++) h.push(i, String(i));
    let n = 0;
    while (h.undo() !== null) n += 1;
    expect(n).toBe(3);
  });

  it('ignores a push of the same state', () => {
    const h = new History('a');
    expect(h.push('a', 'noop')).toBe(false);
    expect(h.canUndo).toBe(false);
  });
});

describe('repair (untrusted timelines)', () => {
  it('keeps a valid timeline intact', () => {
    const tl = fixture();
    const { timeline, fixes } = repairTimeline(JSON.parse(JSON.stringify(tl)), new Set(['a', 'b', 'c', 'song']));
    expect(fixes).toEqual([]);
    expect(timeline).toEqual(tl);
  });

  it('drops clips with unknown media, overlaps, bad numbers and unknown kinds', () => {
    const raw = {
      tracks: [
        {
          id: 't1', kind: 'video', name: 'V', hidden: false, locked: false, muted: false,
          clips: [
            { id: 'ok', kind: 'media', mediaId: 'a', start: 0, duration: 2, sourceStart: 0, speed: 1 },
            { id: 'overlap', kind: 'media', mediaId: 'a', start: 1, duration: 2, sourceStart: 0, speed: 1 },
            { id: 'ghost', kind: 'media', mediaId: 'zzz', start: 5, duration: 2 },
            { id: 'nan', kind: 'media', mediaId: 'a', start: 'x', duration: 2 },
            { id: 'weird', kind: 'hologram', start: 9, duration: 1 },
          ],
        },
        { id: 't2', kind: 'nonsense', clips: [] },
      ],
      markers: [{ time: -1, kind: 'beat' }, { time: 1, kind: 'beat', label: null }],
    };
    const { timeline, fixes } = repairTimeline(raw, new Set(['a']));
    expect(timeline.tracks).toHaveLength(1);
    expect(timeline.tracks[0]!.clips.map((c) => c.id)).toEqual(['ok']);
    expect(timeline.markers).toHaveLength(1);
    expect(fixes.length).toBeGreaterThanOrEqual(4);
    expect(validateTimeline(timeline)).toEqual([]);
  });

  it('fills defaults, clamps values and ignores prototype keys', () => {
    const raw = {
      tracks: [{
        id: 't', kind: 'video', name: 'V', clips: [{
          id: 'c', kind: 'media', mediaId: 'a', start: 0, duration: 1, speed: 1,
          transform: { opacity: { value: 7, keyframes: [{ time: 0, value: 'x' }] } },
          effects: [{ id: 'e', effectId: 'flash', params: JSON.parse('{"__proto__": {"polluted": true}, "ok": 1}'), range: { start: 0.5, end: 0.6 } }, 'junk'],
        }],
      }],
      markers: [],
    };
    const { timeline } = repairTimeline(raw, null);
    const clip = timeline.tracks[0]!.clips[0] as MediaClip;
    expect(clip.transform.opacity).toEqual(constant(1));
    expect(clip.transform.scale).toEqual(constant(1));
    expect(clip.effects).toHaveLength(1);
    expect(clip.effects[0]!.params).toEqual({ ok: 1 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(clip.volume).toEqual(constant(1));
  });

  it('packs a magnetic track that has gaps', () => {
    const raw = { tracks: [{ id: 't', kind: 'video', name: 'V', magnetic: true, clips: [
      { id: 'x', kind: 'adjustment', start: 2, duration: 1 },
      { id: 'y', kind: 'adjustment', start: 5, duration: 1 },
    ] }], markers: [] };
    const { timeline } = repairTimeline(raw, null);
    expect(timeline.tracks[0]!.clips.map((c) => c.start)).toEqual([0, 1]);
  });
});

it('track ids from createTrack are unique', () => {
  const ctx = context();
  const a = createTrack({ tracks: [], markers: [] }, 'video', ctx);
  const b = createTrack(a.timeline, 'video', ctx);
  expect(a.trackId).not.toBe(b.trackId as TrackId);
  expect(b.timeline.tracks.map((t) => t.name)).toEqual(['V1', 'V2']);
});
