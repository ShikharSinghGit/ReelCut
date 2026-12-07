import { describe, expect, it } from 'vitest';
import { CAPTION_FONTS, EFFECT_DEFINITIONS, evaluateEffects, TEXT_ANIMATIONS, TEXT_PRESETS, textPresetStyle, TRANSITION_DEFINITIONS, TRANSITION_GLSL, WORD_TIMED_ANIMATIONS } from '@reelai/effects-library';
import { describeFrame, drawSticker, drawText, STICKER_DEFINITIONS, textSignature, transitionPhase, type StickerLayer, type TextLayer } from '@reelai/render-engine';
import { constant, type Clip, type MediaId } from '@reelai/shared-types';
import { appendClip, createMediaClip, createStickerClip, createTrack, insertClip, setTransition, type EditContext } from '@reelai/timeline-engine';
import { encodeWav } from '../../../apps/web/lib/voiceover';

/** A 2D context that records what is drawn, enough for the text and sticker renderers. */
function recordingContext() {
  const calls: { op: string; alpha: number; filter: string }[] = [];
  const state = { globalAlpha: 1, filter: 'none', font: '', letterSpacing: '0px' };
  const stack: (typeof state)[] = [];
  const target: Record<string, unknown> = {
    ...state,
    save: () => stack.push({ ...(target as unknown as typeof state) }),
    restore: () => Object.assign(target, stack.pop()),
    measureText: (s: string) => ({ width: s.length * 10 }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
  };
  for (const op of ['fillText', 'strokeText', 'fill', 'stroke', 'fillRect']) target[op] = () => calls.push({ op, alpha: target.globalAlpha as number, filter: target.filter as string });
  const ctx = new Proxy(target, { get: (t, k: string) => (k in t ? t[k] : () => undefined), set: (t, k: string, v) => ((t[k] = v), true) });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const IDENTITY = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, crop: { top: 0, right: 0, bottom: 0, left: 0 } };
const textLayer = (animation: string, local: number, extra: Partial<TextLayer> = {}): TextLayer => ({
  kind: 'text', key: 't', text: 'hello big world', style: textPresetStyle(TEXT_PRESETS[0]!, 1080, 1920), words: [], animation, local, duration: 3, transform: IDENTITY, ...extra,
});

describe('text animations', () => {
  it('every animation draws mid-clip and is fully hidden or fading at the very end', () => {
    for (const animation of Object.keys(TEXT_ANIMATIONS)) {
      if (WORD_TIMED_ANIMATIONS.has(animation)) continue;
      const mid = recordingContext();
      drawText(mid.ctx, textLayer(animation, 2.2), 1080, 1920, 1);
      expect(mid.calls.filter((c) => c.op === 'fillText').length, animation).toBeGreaterThan(0);
      if (animation === 'none' || animation === 'pop') continue;
      const end = recordingContext();
      drawText(end.ctx, textLayer(animation, 3), 1080, 1920, 1);
      expect(end.calls.every((c) => c.alpha <= 0.05), animation).toBe(true);
    }
  });

  it('entrances start hidden, and blur-in starts blurred', () => {
    for (const animation of ['slide-up', 'zoom-in', 'spin', 'fade']) {
      const start = recordingContext();
      drawText(start.ctx, textLayer(animation, 0), 1080, 1920, 1);
      expect(start.calls.filter((c) => c.op === 'fillText').every((c) => c.alpha === 0) || start.calls.length === 0, animation).toBe(true);
    }
    const blur = recordingContext();
    drawText(blur.ctx, textLayer('blur-in', 0.1), 1080, 1920, 1);
    expect(blur.calls.some((c) => c.filter.startsWith('blur('))).toBe(true);
  });

  it('reveals words and letters progressively without speech timings', () => {
    const count = (animation: string, local: number) => {
      const r = recordingContext();
      drawText(r.ctx, textLayer(animation, local), 1080, 1920, 1);
      return r.calls.filter((c) => c.op === 'fillText').length;
    };
    expect(count('words', 0.05)).toBe(1);
    expect(count('words', 2)).toBe(3);
    expect(count('letters', 0.01)).toBe(0);
    expect(count('letters', 2)).toBe(3);
  });

  it('redraw signatures change during continuous animations and settle for static ones', () => {
    const at = (a: string, t: number) => textSignature(textLayer(a, t), 1080, 1920);
    expect(at('wave', 1.5)).not.toBe(at('wave', 1.6));
    expect(at('slide-up', 1.5)).toBe(at('slide-up', 1.6));
    expect(at('slide-up', 0.1)).not.toBe(at('slide-up', 0.2));
  });

  it('bundles four fonts', () => {
    expect(CAPTION_FONTS.map((f) => f.family)).toEqual(['Geist', 'Geist Mono', 'Geist Serif', 'Geist Pixel']);
  });
});

describe('stickers', () => {
  it('every sticker draws at several moments, pops in and fades out', () => {
    expect(new Set(STICKER_DEFINITIONS.map((s) => s.id)).size).toBe(STICKER_DEFINITIONS.length);
    for (const s of STICKER_DEFINITIONS) {
      for (const local of [0.1, 0.6, 1.7, 2.9]) {
        const r = recordingContext();
        const layer: StickerLayer = { kind: 'sticker', key: s.id, stickerId: s.id, local, duration: 3, transform: IDENTITY };
        drawSticker(r.ctx, layer, 1080, 1920, 1);
        expect(r.calls.length, `${s.id} at ${local}`).toBeGreaterThan(0);
      }
      const gone = recordingContext();
      drawSticker(gone.ctx, { kind: 'sticker', key: s.id, stickerId: s.id, local: 3, duration: 3, transform: IDENTITY }, 1080, 1920, 1);
      expect(gone.calls.length).toBe(0);
    }
  });

  it('describeFrame emits sticker layers from overlay tracks', () => {
    let n = 0;
    const ctx: EditContext = { media: () => ({ kind: 'video', durationSec: 10 }), newId: () => `id${++n}` };
    const v = createTrack({ tracks: [], markers: [] }, 'video', ctx, { magnetic: true });
    let tl = appendClip(v.timeline, v.trackId, createMediaClip('a' as MediaId, { kind: 'video', durationSec: 10 }, ctx), ctx);
    const o = createTrack(tl, 'overlay', ctx, { name: 'Stickers' });
    tl = insertClip(o.timeline, o.trackId, createStickerClip('heart', 1, 2, ctx), 1, ctx);
    const frame = describeFrame(tl, 1.5, { width: 1080, height: 1920, mediaDuration: () => 10 });
    expect(frame.layers.map((l) => l.kind)).toEqual(['media', 'sticker']);
    expect(frame.layers[1]).toMatchObject({ stickerId: 'heart', local: 0.5, duration: 2 });
    expect(describeFrame(tl, 3.5, { width: 1080, height: 1920, mediaDuration: () => 10 }).layers.map((l) => l.kind)).toEqual(['media']);
  });
});

describe('transitions with a pause', () => {
  it('holds the midpoint for the pause and plays both halves around it', () => {
    expect(transitionPhase(0.25, 1)).toBeCloseTo(0.25);
    expect(transitionPhase(0, 2, 1)).toBe(0);
    expect(transitionPhase(0.25, 2, 1)).toBeCloseTo(0.25);
    expect(transitionPhase(0.5, 2, 1)).toBeCloseTo(0.5);
    expect(transitionPhase(1.2, 2, 1)).toBe(0.5);
    expect(transitionPhase(1.75, 2, 1)).toBeCloseTo(0.75);
    expect(transitionPhase(2, 2, 1)).toBe(1);
  });

  it('a dip to black with a pause shows black between the clips', () => {
    let n = 0;
    const ctx: EditContext = { media: () => ({ kind: 'video', durationSec: 10 }), newId: () => `id${++n}` };
    const v = createTrack({ tracks: [], markers: [] }, 'video', ctx, { magnetic: true });
    let tl = appendClip(v.timeline, v.trackId, { ...createMediaClip('a' as MediaId, { kind: 'video', durationSec: 10 }, ctx, { duration: 3 }), id: 'x' } as Clip, ctx);
    tl = appendClip(tl, v.trackId, { ...createMediaClip('b' as MediaId, { kind: 'video', durationSec: 10 }, ctx, { duration: 3 }), id: 'y' } as Clip, ctx);
    tl = setTransition(tl, 'y', 'fade-black', 1.4, { holdSec: 1 });
    const progress = (t: number) => {
      const l = describeFrame(tl, t, { width: 100, height: 100, mediaDuration: () => 10 }).layers[0]!;
      return l.kind === 'transition' ? l.progress : null;
    };
    // 0.2 s out, 1 s held at the midpoint (black), 0.2 s in.
    expect(progress(3.5)).toBeCloseTo(0.5);
    expect(progress(4.1)).toBeCloseTo(0.5);
    expect(progress(3.05)).toBeLessThan(0.5);
    expect(progress(4.35)).toBeGreaterThan(0.5);
  });
});

describe('effects and transitions library', () => {
  it('every effect gives finite uniforms across its range', () => {
    for (const d of EFFECT_DEFINITIONS) {
      for (const t of [0, 0.3, 0.9]) {
        const { grade, fx } = evaluateEffects([{ id: 'e' as never, effectId: d.id, enabled: true, intensity: constant(1), params: {}, range: { start: 0, end: 1 } }], t, 2);
        for (const v of [...Object.values(grade), ...Object.values(fx)]) expect(Number.isFinite(v), `${d.id} at ${t}`).toBe(true);
      }
    }
    expect(EFFECT_DEFINITIONS.length).toBeGreaterThanOrEqual(28);
  });

  it('every transition code has a shader branch', () => {
    expect(TRANSITION_DEFINITIONS.length).toBeGreaterThanOrEqual(23);
    for (const d of TRANSITION_DEFINITIONS) if (d.code > 0) expect(TRANSITION_GLSL, d.id).toContain(`code == ${d.code})`);
  });
});

describe('voiceover WAV', () => {
  it('encodes a mono 16-bit WAV, averaging channels', () => {
    const left = new Float32Array([0, 1, -1, 0.5]);
    const right = new Float32Array([0, 1, 1, 0.5]);
    const blob = encodeWav({ numberOfChannels: 2, length: 4, sampleRate: 48000, getChannelData: (c) => (c ? right : left) });
    expect(blob.size).toBe(44 + 8);
    expect(blob.type).toBe('audio/wav');
  });

  it('writes a valid header and samples', async () => {
    const blob = encodeWav({ numberOfChannels: 1, length: 2, sampleRate: 44100, getChannelData: () => new Float32Array([1, -1]) });
    const v = new DataView(await blob.arrayBuffer());
    expect(String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3))).toBe('RIFF');
    expect(v.getUint32(24, true)).toBe(44100);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getInt16(44, true)).toBe(32767);
    expect(v.getInt16(46, true)).toBe(-32768);
  });
});
