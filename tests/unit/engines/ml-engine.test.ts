import { describe, expect, it } from 'vitest';
import { valueAt } from '@reelai/animation-engine';
import { CAPTION_TEMPLATES, captionTemplate, filterPreset, LOOK_TEMPLATES, scaledStyle, transitionDefinition } from '@reelai/effects-library';
import {
  captionClips,
  dropRepeats,
  groupCaptions,
  mergeWindows,
  MODELS,
  reframeKeyframes,
  smoothPath,
  trackSubject,
  windows,
  wordsFromChunks,
  type Detection,
  type FrameDetections,
  type Word,
} from '@reelai/ml-engine';
import { activeWord, describeFrame, tokens, wrap, type TextLayer } from '@reelai/render-engine';
import { constant, type Clip, type MediaId, type Timeline } from '@reelai/shared-types';
import {
  appendClip,
  CAPTIONS_TRACK_ID,
  createMediaClip,
  createTrack,
  repairTimeline,
  restyleCaptions,
  setCaptions,
  setReframe,
  setTransitionsOnCuts,
  updateText,
  type EditContext,
} from '@reelai/timeline-engine';
import { measureFrame, motionCentroid } from '@reelai/video-engine';

const w = (text: string, start: number, end: number): Word => ({ text, start, end });

describe('transcripts', () => {
  it('shifts words by the window start, fills missing ends and drops non-speech markers', () => {
    const words = wordsFromChunks(
      [
        { text: ' Hello', timestamp: [0.5, 0.9] },
        { text: ' [BLANK_AUDIO]', timestamp: [0.9, 2] },
        { text: ' (music)', timestamp: [2, 3] },
        { text: ' world', timestamp: [3, null] },
      ],
      10,
    );
    expect(words).toEqual([w('Hello', 10.5, 10.9), { text: 'world', start: 13, end: 13.4 }]);
  });

  it('keeps word times increasing', () => {
    const words = wordsFromChunks([{ text: 'a', timestamp: [1, 2] }, { text: 'b', timestamp: [1.5, 2.5] }], 0);
    expect(words[1]!.start).toBe(2);
  });

  it('cuts phrases Whisper repeats three times or more', () => {
    const rep = ['thank', 'you'].flatMap(() => []).concat(...Array.from({ length: 4 }, (_, i) => [w('Thank', i * 2, i * 2 + 0.5), w('you.', i * 2 + 0.5, i * 2 + 1)]));
    expect(dropRepeats([w('Hi', -1, -0.5), ...rep]).map((x) => x.text)).toEqual(['Hi', 'Thank', 'you.']);
    const ok = [w('no', 0, 1), w('no', 1, 2), w('way', 2, 3)];
    expect(dropRepeats(ok)).toHaveLength(3);
  });

  it('plans overlapping 30 s windows and merges them without losing or doubling words', () => {
    expect(windows(20)).toEqual([{ start: 0, end: 20 }]);
    expect(windows(70)).toEqual([{ start: 0, end: 30 }, { start: 25, end: 55 }, { start: 50, end: 70 }]);
    const merged = mergeWindows([
      { start: 0, end: 30, words: [w('a', 1, 2), w('b', 26, 27), w('c', 28.5, 29)] },
      { start: 25, end: 55, words: [w('b', 26.1, 27), w('c', 28.4, 29), w('d', 40, 41)] },
    ]);
    expect(merged.map((x) => x.text)).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('caption grouping', () => {
  const words = [w('Welcome', 0, 0.4), w('to', 0.4, 0.5), w('the', 0.5, 0.6), w('harbour.', 0.6, 1.1), w('The', 1.3, 1.4), w('sun', 1.4, 1.7), w('rises', 3, 3.5)];

  it('breaks at sentence ends and long pauses', () => {
    const lines = groupCaptions(words, { maxChars: 40, maxLines: 2 });
    expect(lines.map((l) => l.text)).toEqual(['Welcome to the harbour.', 'The sun', 'rises']);
  });

  it('respects the template line length and keeps captions from overlapping', () => {
    const lines = groupCaptions(words, { maxChars: 8, maxLines: 1 });
    expect(lines.every((l) => l.text.length <= 8 || l.words.length === 1)).toBe(true);
    for (let i = 1; i < lines.length; i++) expect(lines[i]!.start).toBeGreaterThanOrEqual(lines[i - 1]!.end - 1e-9);
  });

  it('builds styled text clips with clip-relative word timings', () => {
    const t = captionTemplate('bold-pop');
    const clips = captionClips(groupCaptions(words, { maxChars: 40, maxLines: 2 }), t, 1080, 1920, () => 'id');
    expect(clips[0]).toMatchObject({ kind: 'text', start: 0, text: 'Welcome to the harbour.', animationPresetId: 'word-pop', templateId: 'bold-pop' });
    expect(clips[1]!.words![0]).toEqual({ text: 'The', start: 0, end: 0.1 });
    expect(clips[0]!.transform.y.value).toBe(Math.round(t.positionY * 1920));
  });
});

describe('caption templates and looks', () => {
  it('scale with the output size', () => {
    const t = captionTemplate('classic');
    expect(scaledStyle(t, 720, 1280).fontSize).toBe(Math.round(t.style.fontSize * (720 / 1080)));
    expect(captionTemplate('nope').id).toBe('classic');
    expect(new Set(CAPTION_TEMPLATES.map((x) => x.id)).size).toBe(CAPTION_TEMPLATES.length);
  });

  it('looks refer only to filters, captions and transitions that exist', () => {
    for (const look of LOOK_TEMPLATES) {
      if (look.filterPresetId) expect(filterPreset(look.filterPresetId), look.id).not.toBeNull();
      expect(CAPTION_TEMPLATES.some((t) => t.id === look.captionTemplateId)).toBe(true);
      if (look.transitionId) expect(transitionDefinition(look.transitionId)).not.toBeNull();
    }
  });

  it('every model has a size, a licence and a Hugging Face repository', () => {
    for (const m of MODELS) {
      expect(m.approxMB).toBeGreaterThan(0);
      expect(m.licence).toMatch(/Apache|MIT/);
      expect(m.repo).toMatch(/^[\w-]+\/[\w.-]+$/);
    }
  });
});

describe('text layout', () => {
  const measure = (s: string) => s.length * 10;
  it('wraps words into lines that fit, giving an over-long word its own line', () => {
    const items = tokens({ text: 'one two three fourfivesix', words: [], style: scaledStyle(captionTemplate('classic'), 1080, 1920) });
    expect(wrap(items, 80, measure).map((l) => l.map((t) => t.text).join(' '))).toEqual(['one two', 'three', 'fourfivesix']);
  });

  it('uppercases when the style asks', () => {
    expect(tokens({ text: 'hi there', words: [], style: { ...captionTemplate('bold-pop').style } }).map((t) => t.text)).toEqual(['HI', 'THERE']);
  });

  it('finds the word being spoken, holding briefly after it ends', () => {
    const ws = [w('a', 0, 0.3), w('b', 0.5, 0.8), w('c', 2, 2.3)];
    expect(activeWord(ws, -0.1)).toBe(-1);
    expect(activeWord(ws, 0.6)).toBe(1);
    expect(activeWord(ws, 0.95)).toBe(1);
    expect(activeWord(ws, 1.5)).toBe(-1);
    expect(activeWord(ws, 5)).toBe(2);
  });
});

function ctx(): EditContext {
  let n = 0;
  return { media: () => ({ kind: 'video', durationSec: 10 }), newId: () => `ml${++n}` };
}

function base(): Timeline {
  const c = ctx();
  const v = createTrack({ tracks: [], markers: [] }, 'video', c, { magnetic: true });
  let tl = appendClip(v.timeline, v.trackId, { ...createMediaClip('a' as MediaId, c.media('a' as MediaId)!, c, { duration: 2 }), id: 'A' } as Clip, c);
  tl = appendClip(tl, v.trackId, { ...createMediaClip('b' as MediaId, c.media('b' as MediaId)!, c, { duration: 2 }), id: 'B' } as Clip, c);
  return tl;
}

describe('caption and look edits', () => {
  const lines = groupCaptions([w('Hello', 0.2, 0.6), w('there.', 0.6, 1), w('Bye', 2.5, 3)], { maxChars: 40, maxLines: 2 });
  const clips = captionClips(lines, captionTemplate('classic'), 1080, 1920, (() => { let i = 0; return () => `cap${++i}`; })());

  it('puts captions on their own track on top, and removes it when empty', () => {
    let tl = setCaptions(base(), clips);
    expect(tl.tracks.at(-1)).toMatchObject({ id: CAPTIONS_TRACK_ID, kind: 'text' });
    expect(tl.tracks.at(-1)!.clips).toHaveLength(2);
    tl = setCaptions(tl, []);
    expect(tl.tracks.some((t) => t.id === CAPTIONS_TRACK_ID)).toBe(false);
  });

  it('keeps word timings when an edit keeps the word count, and drops them otherwise', () => {
    let tl = setCaptions(base(), clips);
    tl = updateText(tl, 'cap1', { text: 'Hello friend.' });
    const c1 = tl.tracks.at(-1)!.clips[0]!;
    expect(c1.kind === 'text' && c1.words?.map((x) => x.text)).toEqual(['Hello', 'friend.']);
    tl = updateText(tl, 'cap1', { text: 'Hi' });
    const c2 = tl.tracks.at(-1)!.clips[0]!;
    expect(c2.kind === 'text' && c2.words).toBeUndefined();
  });

  it('restyles every caption at once', () => {
    const t = captionTemplate('karaoke');
    const tl = restyleCaptions(setCaptions(base(), clips), scaledStyle(t, 1080, 1920), t.animation, t.id, 500);
    for (const c of tl.tracks.at(-1)!.clips) expect(c).toMatchObject({ templateId: 'karaoke', animationPresetId: 'karaoke', transform: { y: constant(500) } });
  });

  it('puts a transition on every cut and removes them', () => {
    let tl = setTransitionsOnCuts(base(), base().tracks[0]!.id, 'cross-dissolve');
    expect(tl.tracks[0]!.clips[1]!.transitionIn?.transitionId).toBe('cross-dissolve');
    expect(tl.tracks[0]!.clips[0]!.transitionIn).toBeNull();
    tl = setTransitionsOnCuts(tl, tl.tracks[0]!.id, null);
    expect(tl.tracks[0]!.clips[1]!.transitionIn).toBeNull();
  });

  it('renders captions as text layers above the video', () => {
    const tl = setCaptions(base(), clips);
    const f = describeFrame(tl, 0.4, { width: 1080, height: 1920, mediaDuration: () => 10 });
    expect(f.layers.map((l) => l.kind)).toEqual(['media', 'text']);
    expect((f.layers[1] as TextLayer)).toMatchObject({ text: 'Hello there.', animation: 'fade' });
    expect((f.layers[1] as TextLayer).local).toBeCloseTo(0.2);
  });

  it('repairs untrusted text styles: only colours, bounded sizes and sane word lists', () => {
    const raw = setCaptions(base(), clips);
    const bad = JSON.parse(JSON.stringify(raw));
    const t = bad.tracks.at(-1).clips[0];
    t.style.color = 'url(javascript:alert(1))';
    t.style.fontSize = 1e9;
    t.words = [{ text: 'ok', start: 0, end: 1 }, { text: 5 }, 'x'];
    const { timeline } = repairTimeline(bad, new Set(['a', 'b']));
    const fixed = timeline.tracks.at(-1)!.clips[0]!;
    expect(fixed.kind === 'text' && fixed.style.color).toBe('#ffffff');
    expect(fixed.kind === 'text' && fixed.style.fontSize).toBe(600);
    expect(fixed.kind === 'text' && fixed.words).toEqual([{ text: 'ok', start: 0, end: 1 }]);
  });

  it('applies reframe offsets to a clip', () => {
    const anim = { value: 100, keyframes: [{ time: 0, value: 100, easing: { type: 'linear' as const } }, { time: 1, value: -100, easing: { type: 'linear' as const } }] };
    const tl = setReframe(base(), 'A', anim, null);
    expect(valueAt(tl.tracks[0]!.clips[0]!.transform.x, 0.5)).toBe(0);
    expect(tl.tracks[0]!.clips[0]!.transform.y).toEqual(constant(0));
  });
});

const det = (label: string, x: number, score = 0.9, size = 0.2): Detection => ({ label, score, box: { xmin: x - size / 2, ymin: 0.3, xmax: x + size / 2, ymax: 0.3 + size } });

describe('subject tracking', () => {
  it('follows one subject across frames and interpolates frames where it was missed', () => {
    const frames: FrameDetections[] = [
      { time: 0, detections: [det('person', 0.3)] },
      { time: 0.5, detections: [] },
      { time: 1, detections: [det('person', 0.4)] },
      { time: 1.5, detections: [det('person', 0.45)] },
    ];
    const path = trackSubject(frames)!;
    expect(path.map((p) => p.cx)).toEqual([0.3, 0.35, 0.4, 0.45].map((x) => expect.closeTo(x, 5)));
  });

  it('prefers a person over a bigger object, and the longest-lived track', () => {
    const frames: FrameDetections[] = [0, 0.5, 1].map((time) => ({ time, detections: [det('person', 0.7, 0.8, 0.15), det('chair', 0.2, 0.95, 0.3)] }));
    expect(trackSubject(frames)![0]!.cx).toBeCloseTo(0.7);
  });

  it('ignores weak detections and returns null when nothing is found', () => {
    expect(trackSubject([{ time: 0, detections: [det('person', 0.5, 0.2)] }])).toBeNull();
    expect(trackSubject([])).toBeNull();
  });

  it('smooths jitter inside the dead zone and eases towards real moves', () => {
    const jitter = [0, 0.5, 1, 1.5].map((time, i) => ({ time, cx: 0.5 + (i % 2 ? 0.02 : -0.02), cy: 0.5 }));
    expect(new Set(smoothPath(jitter).map((p) => p.cx.toFixed(3))).size).toBe(1);
    const jump = [{ time: 0, cx: 0.2, cy: 0.5 }, { time: 0.2, cx: 0.8, cy: 0.5 }, { time: 2, cx: 0.8, cy: 0.5 }];
    const s = smoothPath(jump);
    expect(s[1]!.cx).toBeGreaterThan(0.2);
    expect(s[1]!.cx).toBeLessThan(0.8);
    expect(s[2]!.cx).toBeCloseTo(0.8, 1);
  });
});

describe('reframe keyframes', () => {
  const clip = { sourceStart: 0, sourceEnd: 4, speed: 1, duration: 4 };
  const landscape = { width: 1920, height: 1080 };
  const vertical = { width: 1080, height: 1920 };

  it('slides a vertical crop of landscape footage to follow the subject, within the frame edges', () => {
    const path = [0, 1, 2, 3, 4].map((t) => ({ time: t, cx: 0.1 + t * 0.2, cy: 0.5 }));
    const r = reframeKeyframes(path, clip, landscape, vertical);
    expect(r.y).toBeNull();
    const shownW = 1920 * (1920 / 1080);
    const frac = 1080 / shownW;
    const limit = (0.5 - frac / 2) * shownW;
    expect(r.x!.keyframes[0]!.value).toBeCloseTo(limit, 0);
    expect(r.x!.keyframes.at(-1)!.value).toBeCloseTo(-limit, 0);
    expect(valueAt(r.x!, 2)).toBeCloseTo(0, 0);
  });

  it('drops keyframes on straight-line motion and leaves still subjects constant', () => {
    const linear = [0, 1, 2, 3, 4].map((t) => ({ time: t, cx: 0.4 + t * 0.05, cy: 0.5 }));
    expect(reframeKeyframes(linear, clip, landscape, vertical).x!.keyframes).toHaveLength(2);
    const still = [0, 2, 4].map((t) => ({ time: t, cx: 0.6, cy: 0.5 }));
    expect(reframeKeyframes(still, clip, landscape, vertical).x!.keyframes).toEqual([]);
  });

  it('does nothing when the output shows the whole width', () => {
    expect(reframeKeyframes([{ time: 0, cx: 0.9, cy: 0.5 }], clip, landscape, landscape)).toEqual({ x: null, y: null, keyframes: 0 });
  });

  it('maps source time to clip time with speed', () => {
    const path = [{ time: 2, cx: 0.2, cy: 0.5 }, { time: 4, cx: 0.8, cy: 0.5 }];
    const r = reframeKeyframes(path, { sourceStart: 2, sourceEnd: 4, speed: 2, duration: 1 }, landscape, vertical);
    expect(r.x!.keyframes.map((k) => k.time)).toEqual([0, 1]);
  });
});

describe('motion subject (video analysis v2)', () => {
  const frame = (squareX: number) => {
    const w = 64;
    const h = 48;
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        // Static stripes, plus a moving white square.
        const v = x >= squareX && x < squareX + 6 && y >= 20 && y < 26 ? 255 : x % 8 < 4 ? 40 : 160;
        px[i] = px[i + 1] = px[i + 2] = v;
        px[i + 3] = 255;
      }
    }
    return measureFrame(px, w, h);
  };

  it('finds what moved, ignoring the static texture', () => {
    const c = motionCentroid(frame(10), frame(14), 0, 0)!;
    expect(c.x).toBeGreaterThan(0.15);
    expect(c.x).toBeLessThan(0.35);
    expect(c.y).toBeCloseTo(23 / 48, 1);
  });

  it('returns null for a still frame', () => {
    expect(motionCentroid(frame(10), frame(10), 0, 0)).toBeNull();
  });
});
