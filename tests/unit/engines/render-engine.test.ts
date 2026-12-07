import { describe, expect, it } from 'vitest';
import { buildTimeline, mergeAiTimeline } from '@reelai/ai-engine';
import { audibleAt, describeFrame, frameSources, type MediaLayer, type TransitionLayer } from '@reelai/render-engine';
import { constant, type Clip, type EditDecision, type MediaId, type Timeline } from '@reelai/shared-types';
import { addEffect, appendClip, createMediaClip, createTrack, insertClip, setClipProperty, setFilter, setGlobalFilter, setTransition, toggleClipKeyframe, updateTrack, type EditContext } from '@reelai/timeline-engine';
import { STYLE_PROFILES } from '@reelai/ai-engine';

function context(): EditContext {
  let n = 0;
  return { media: (id) => (id === 'song' ? { kind: 'audio', durationSec: 60 } : { kind: 'video', durationSec: 5 }), newId: () => `id${++n}` };
}

const frameCtx = { width: 1080, height: 1920, mediaDuration: () => 5 };

function twoShots(ctx = context()): Timeline {
  let tl: Timeline = { tracks: [], markers: [] };
  const v1 = createTrack(tl, 'video', ctx, { magnetic: true });
  tl = v1.timeline;
  tl = appendClip(tl, v1.trackId, { ...createMediaClip('a' as MediaId, ctx.media('a' as MediaId)!, ctx, { duration: 2 }), id: 'A' } as Clip, ctx);
  tl = appendClip(tl, v1.trackId, { ...createMediaClip('b' as MediaId, ctx.media('b' as MediaId)!, ctx, { duration: 2, sourceStart: 1 }), id: 'B' } as Clip, ctx);
  return tl;
}

describe('describeFrame', () => {
  it('shows the clip under the playhead with its source time', () => {
    const f = describeFrame(twoShots(), 2.5, frameCtx);
    expect(f.layers).toHaveLength(1);
    expect(f.layers[0]).toMatchObject({ kind: 'media', key: 'B', mediaId: 'b' });
    expect((f.layers[0] as MediaLayer).sourceTime).toBeCloseTo(1.5);
  });

  it('shows nothing past the end, and skips hidden tracks', () => {
    expect(describeFrame(twoShots(), 4.5, frameCtx).layers).toEqual([]);
    const tl = twoShots();
    expect(describeFrame(updateTrack(tl, tl.tracks[0]!.id, { hidden: true }), 1, frameCtx).layers).toEqual([]);
  });

  it('evaluates keyframed transforms at the frame time', () => {
    let tl = twoShots();
    tl = toggleClipKeyframe(tl, 'A', 'opacity', 0);
    tl = toggleClipKeyframe(setClipProperty(tl, 'A', 'opacity', 0, 0), 'A', 'opacity', 2);
    tl = setClipProperty(tl, 'A', 'opacity', 1, 2);
    const mid = (describeFrame(tl, 1, frameCtx).layers[0] as MediaLayer).transform.opacity;
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
  });

  it('runs a transition over the start of the incoming clip, with the outgoing clip continuing', () => {
    const tl = setTransition(twoShots(), 'B', 'cross-dissolve', 0.5);
    const f = describeFrame(tl, 2.25, frameCtx);
    const tr = f.layers[0] as TransitionLayer;
    expect(tr.kind).toBe('transition');
    expect(tr.progress).toBeCloseTo(0.5, 1);
    expect(tr.from.key).toBe('A');
    expect(tr.from.sourceTime).toBeCloseTo(2.25);
    expect(tr.to.sourceTime).toBeCloseTo(1.25);
    expect(frameSources(f).map((s) => s.key)).toEqual(['A', 'B']);
    expect(describeFrame(tl, 2.6, frameCtx).layers[0]!.kind).toBe('media');
  });

  it('holds the last source frame when the outgoing clip runs out of footage', () => {
    const ctx = context();
    let tl = twoShots(ctx);
    tl = setTransition(tl, 'B', 'cross-dissolve', 0.8);
    const f = describeFrame(tl, 2.7, { ...frameCtx, mediaDuration: () => 2.3 });
    expect((f.layers[0] as TransitionLayer).from.sourceTime).toBeCloseTo(2.26);
  });

  it('combines filters, adjustments and effects into the layer', () => {
    const ctx = context();
    let tl = setFilter(twoShots(ctx), 'A', 'mono', 1, ctx);
    tl = addEffect(tl, 'A', 'flash', ctx, { at: 0.5 }).timeline;
    const layer = describeFrame(tl, 0.5, frameCtx).layers[0] as MediaLayer;
    expect(layer.grade.mono).toBe(1);
    expect(layer.fx.flash).toBeGreaterThan(0.5);
  });

  it('puts adjustment layers above the tracks below them', () => {
    const ctx = context();
    const tl = setGlobalFilter(twoShots(ctx), 'mono', 1, 4, ctx);
    const f = describeFrame(tl, 1, frameCtx);
    expect(f.layers.map((l) => l.kind)).toEqual(['media', 'adjustment']);
    expect(f.layers[1]!.kind === 'adjustment' && f.layers[1]!.grade.mono).toBe(1);
  });

  it('stacks overlay tracks above the main track in order', () => {
    const ctx = context();
    let tl = twoShots(ctx);
    const v2 = createTrack(tl, 'video', ctx);
    tl = insertClip(v2.timeline, v2.trackId, { ...createMediaClip('c' as MediaId, ctx.media('c' as MediaId)!, ctx, { duration: 1 }), id: 'C' } as Clip, 0.5, ctx);
    expect(describeFrame(tl, 1, frameCtx).layers.map((l) => (l as MediaLayer).key)).toEqual(['A', 'C']);
  });
});

describe('audibleAt', () => {
  it('lists clips with sound and skips muted clips and tracks', () => {
    const ctx = context();
    let tl = twoShots(ctx);
    const a1 = createTrack(tl, 'audio', ctx);
    tl = insertClip(a1.timeline, a1.trackId, { ...createMediaClip('song' as MediaId, ctx.media('song' as MediaId)!, ctx, { duration: 4 }), id: 'S' } as Clip, 0, ctx);
    expect(audibleAt(tl, 1, frameCtx).map((a) => a.key)).toEqual(['A', 'S']);
    tl = updateTrack(tl, tl.tracks[0]!.id, { muted: true });
    expect(audibleAt(tl, 1, frameCtx).map((a) => a.key)).toEqual(['S']);
    tl = setClipProperty(tl, 'S', 'volume', 0.25);
    expect(audibleAt(tl, 1, frameCtx)[0]!.gain).toBe(0.25);
  });

  it('cross-fades the sound of two clips during a transition', () => {
    const tl = setTransition(twoShots(), 'B', 'cross-dissolve', 0.5);
    const sound = audibleAt(tl, 2.25, frameCtx);
    expect(sound.map((s) => s.key).sort()).toEqual(['A', 'B']);
    expect(sound.reduce((a, s) => a + s.gain, 0)).toBeCloseTo(1);
  });
});

describe('mergeAiTimeline', () => {
  const ctx = context();
  const decision = (id: string, start: number, end: number, mediaId: string, sourceStart: number): EditDecision => ({
    id, clipId: `clip-${id}`, start, end, mediaId: mediaId as MediaId, sourceStart, sourceEnd: sourceStart + (end - start), speed: 1, score: 1, reason: '', status: 'proposed', alternatives: [],
  });
  const build = (ds: EditDecision[]) =>
    buildTimeline(ds, { music: null, musicStart: 0, duration: 4, style: 'cinematic', profile: STYLE_PROFILES.cinematic, intensity: 0, musicMediaId: null });

  it('marks the AI track magnetic', () => {
    expect(build([decision('d1', 0, 2, 'a', 0)]).tracks[0]!.magnetic).toBe(true);
  });

  it('keeps user tracks and the look of shots that survive', () => {
    const original = build([decision('d1', 0, 2, 'a', 0), decision('d2', 2, 4, 'b', 1)]);
    let edited = setFilter(original, 'clip-d1', 'mono', 0.7, ctx);
    edited = setClipProperty(edited, 'clip-d1', 'scale', 1.3);
    const v2 = createTrack(edited, 'video', ctx);
    edited = insertClip(v2.timeline, v2.trackId, { ...createMediaClip('c' as MediaId, ctx.media('c' as MediaId)!, ctx, { duration: 1 }), id: 'USER' } as Clip, 0, ctx);
    edited = { ...edited, markers: [{ time: 1, kind: 'user', label: 'mine' }] };

    // The AI replaces the second shot and keeps the first.
    const regenerated = build([decision('d1', 0, 2, 'a', 0), decision('d3', 2, 4, 'c', 0)]);
    const merged = mergeAiTimeline(edited, regenerated);
    expect(merged.tracks.map((t) => t.id)).toEqual(['track-video-1', v2.trackId]);
    const kept = merged.tracks[0]!.clips[0]!;
    expect(kept.transform.scale).toEqual(constant(1.3));
    expect(kept.effects.map((e) => e.effectId)).toEqual(['filter']);
    expect(merged.tracks[0]!.clips[1]!.effects).toEqual([]);
    expect(merged.markers).toEqual([{ time: 1, kind: 'user', label: 'mine' }]);
  });

  it('does not carry a look onto different footage', () => {
    const original = build([decision('d1', 0, 2, 'a', 0)]);
    const edited = setFilter(original, 'clip-d1', 'mono', 1, ctx);
    const merged = mergeAiTimeline(edited, build([decision('d1', 0, 2, 'b', 0)]));
    expect(merged.tracks[0]!.clips[0]!.effects).toEqual([]);
  });

  it('places AI tracks under user tracks when the user had none', () => {
    const ctx2 = context();
    const user = createTrack({ tracks: [], markers: [] }, 'video', ctx2);
    const merged = mergeAiTimeline(user.timeline, build([decision('d1', 0, 2, 'a', 0)]));
    expect(merged.tracks.map((t) => t.id)).toEqual(['track-video-1', user.trackId]);
  });
});
