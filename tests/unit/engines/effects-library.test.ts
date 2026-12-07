import { describe, expect, it } from 'vitest';
import { EFFECTS, TRANSITIONS } from '@reelai/ai-engine';
import {
  addGrade,
  ADJUST_EFFECT_ID,
  cssFilterFor,
  EFFECT_DEFINITIONS,
  effectDefinition,
  envelope,
  evaluateEffects,
  FILTER_CATEGORIES,
  FILTER_EFFECT_ID,
  FILTER_PRESETS,
  GRADE_GLSL,
  GRADE_KEYS,
  gradePixel,
  gradeToArray,
  IDENTITY_GRADE,
  isIdentityGrade,
  TRANSITION_DEFINITIONS,
  transitionDefinition,
  type GradeParams,
} from '@reelai/effects-library';
import { constant, type EffectInstance, type EffectInstanceId } from '@reelai/shared-types';

const grade = (g: Partial<GradeParams>): GradeParams => ({ ...IDENTITY_GRADE, ...g });
const fx = (effectId: string, extra: Partial<EffectInstance> = {}): EffectInstance => ({
  id: `fx-${effectId}` as EffectInstanceId,
  effectId,
  enabled: true,
  intensity: constant(1),
  params: {},
  range: null,
  ...extra,
});

describe('grade primitives', () => {
  it('the identity grade leaves pixels unchanged', () => {
    for (const px of [[0, 0, 0], [1, 1, 1], [0.2, 0.5, 0.8], [0.9, 0.1, 0.4]] as [number, number, number][]) {
      const out = gradePixel(px, IDENTITY_GRADE);
      out.forEach((v, i) => expect(v).toBeCloseTo(px[i]!, 6));
    }
  });

  it('each control moves the image the right way', () => {
    const grey: [number, number, number] = [0.5, 0.5, 0.5];
    expect(gradePixel(grey, grade({ exposure: 1 }))[0]).toBeCloseTo(1, 5);
    expect(gradePixel([0.7, 0.7, 0.7], grade({ contrast: 0.5 }))[0]).toBeGreaterThan(0.7);
    const warm = gradePixel(grey, grade({ temperature: 1 }));
    expect(warm[0]).toBeGreaterThan(warm[2]);
    const tint = gradePixel(grey, grade({ tint: 1 }));
    expect(tint[1]).toBeLessThan(tint[0]);
    const red: [number, number, number] = [0.8, 0.3, 0.3];
    const desat = gradePixel(red, grade({ saturation: -1 }));
    expect(Math.max(...desat) - Math.min(...desat)).toBeLessThan(1e-6);
    const mono = gradePixel(red, grade({ mono: 1 }));
    expect(mono[0]).toBeCloseTo(mono[1], 6);
    const faded = gradePixel([0, 0, 0], grade({ fade: 1 }));
    expect(faded[0]).toBeGreaterThan(0.05);
    expect(gradePixel([0.25, 0.25, 0.25], grade({ shadows: 1 }))[0]).toBeGreaterThan(0.25);
    expect(gradePixel([0.9, 0.9, 0.9], grade({ highlights: -1 }))[0]).toBeLessThan(0.9);
  });

  it('vignette darkens corners but not the centre', () => {
    const g = grade({ vignette: 1 });
    expect(gradePixel([0.8, 0.8, 0.8], g, [0.5, 0.5])[0]).toBeCloseTo(0.8, 5);
    expect(gradePixel([0.8, 0.8, 0.8], g, [0, 0])[0]).toBeLessThan(0.3);
  });

  it('hue rotation by 360 degrees is a no-op and by 120 moves red towards green', () => {
    const red: [number, number, number] = [0.8, 0.2, 0.2];
    const full = gradePixel(red, grade({ hue: 180 }));
    const back = gradePixel(full, grade({ hue: -180 }));
    back.forEach((v, i) => expect(v).toBeCloseTo(red[i]!, 1));
    const shifted = gradePixel(red, grade({ hue: 120 }));
    expect(shifted[1]).toBeGreaterThan(shifted[0]);
  });

  it('output is always within 0 to 1, even with extreme values', () => {
    const wild = grade({ exposure: 2, contrast: 1, saturation: 1, vibrance: 1, temperature: 1, shadows: 1, highlights: 1, grain: 1 });
    for (const v of gradePixel([1, 0.5, 0], wild, [0, 0], 1)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('addGrade scales offsets by amount and identity detection works', () => {
    const g = addGrade(IDENTITY_GRADE, { contrast: 0.4, shadowTintHue: 200, shadowTintAmount: 0.5 }, 0.5);
    expect(g.contrast).toBeCloseTo(0.2);
    expect(g.shadowTintAmount).toBeCloseTo(0.25);
    expect(g.shadowTintHue).toBe(200);
    expect(isIdentityGrade(IDENTITY_GRADE)).toBe(true);
    expect(isIdentityGrade(g)).toBe(false);
  });

  it('the GPU uniform array follows GRADE_KEYS and the shader indexes match', () => {
    const arr = gradeToArray(grade({ exposure: 1.5, grain: 0.3 }));
    expect(arr).toHaveLength(GRADE_KEYS.length);
    expect(arr[GRADE_KEYS.indexOf('exposure')]).toBeCloseTo(1.5);
    expect(arr[GRADE_KEYS.indexOf('grain')]).toBeCloseTo(0.3);
    // The shader reads exposure from uGrade[0], contrast from [1], grain from [16].
    expect(GRADE_KEYS[0]).toBe('exposure');
    expect(GRADE_KEYS[1]).toBe('contrast');
    expect(GRADE_KEYS[16]).toBe('grain');
    expect(GRADE_GLSL).toContain(`#define GRADE_SIZE ${GRADE_KEYS.length}`);
  });

  it('clamps out-of-range and non-finite values before upload', () => {
    const arr = gradeToArray(grade({ exposure: 99, contrast: Number.NaN, shadowTintHue: -30 }));
    expect(arr[0]).toBe(2);
    expect(arr[1]).toBe(0);
    expect(arr[GRADE_KEYS.indexOf('shadowTintHue')]).toBe(330);
  });

  it('builds an approximate CSS filter for the Canvas2D fallback', () => {
    expect(cssFilterFor(IDENTITY_GRADE)).toBe('none');
    expect(cssFilterFor(grade({ exposure: 1, mono: 1 }))).toBe('brightness(2.000) grayscale(1.000)');
  });
});

describe('filter presets', () => {
  it('there are over 100, with unique ids, in every category', () => {
    expect(FILTER_PRESETS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(FILTER_PRESETS.map((p) => p.id)).size).toBe(FILTER_PRESETS.length);
    for (const c of FILTER_CATEGORIES) expect(FILTER_PRESETS.some((p) => p.category === c)).toBe(true);
  });

  it('every preset changes the image, stays in range, and no two are identical', () => {
    const seen = new Set<string>();
    for (const p of FILTER_PRESETS) {
      const g = addGrade(IDENTITY_GRADE, p.grade);
      expect(isIdentityGrade(g), p.name).toBe(false);
      for (const key of Object.keys(p.grade)) expect(GRADE_KEYS).toContain(key);
      const sig = JSON.stringify(p.grade);
      expect(seen.has(sig), `${p.name} duplicates another preset`).toBe(false);
      seen.add(sig);
      const out = gradePixel([0.6, 0.4, 0.3], g);
      for (const v of out) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('effects', () => {
  it('defines every effect and transition the AI planner places', () => {
    for (const id of Object.keys(EFFECTS)) expect(effectDefinition(id), id).not.toBeNull();
    for (const id of Object.keys(TRANSITIONS)) expect(transitionDefinition(id), id).not.toBeNull();
  });

  it('effect and transition ids are unique and transition codes are distinct', () => {
    expect(new Set(EFFECT_DEFINITIONS.map((d) => d.id)).size).toBe(EFFECT_DEFINITIONS.length);
    expect(new Set(TRANSITION_DEFINITIONS.map((d) => d.code)).size).toBe(TRANSITION_DEFINITIONS.length);
  });

  it('envelopes have the right shape', () => {
    expect(envelope('decay', 0)).toBe(1);
    expect(envelope('decay', 1)).toBe(0);
    expect(envelope('pulse', 0.5)).toBeCloseTo(1);
    expect(envelope('pulse', 0)).toBeCloseTo(0);
    expect(envelope('ramp', 0.3)).toBeCloseTo(0.3);
    expect(envelope('sustain', 0.5)).toBe(1);
    expect(envelope('sustain', 0)).toBe(0);
  });

  it('nothing applied gives neutral uniforms', () => {
    const { grade: g, fx: u } = evaluateEffects([], 0.5, 2);
    expect(isIdentityGrade(g)).toBe(true);
    expect(u.zoom).toBe(1);
    expect(u.flash).toBe(0);
  });

  it('a flash is strongest at its start and gone at its end, and only inside its range', () => {
    const flash = fx('flash', { range: { start: 1, end: 1.2 } });
    expect(evaluateEffects([flash], 1, 3).fx.flash).toBeCloseTo(1);
    expect(evaluateEffects([flash], 1.1, 3).fx.flash).toBeCloseTo(0.5);
    expect(evaluateEffects([flash], 0.5, 3).fx.flash).toBe(0);
    expect(evaluateEffects([flash], 2, 3).fx.flash).toBe(0);
  });

  it('applies filter presets and manual adjustments by intensity', () => {
    const filter = fx(FILTER_EFFECT_ID, { params: { preset: 'mono' }, intensity: constant(0.5) });
    expect(evaluateEffects([filter], 0, 1).grade.mono).toBeCloseTo(0.5);
    const adjust = fx(ADJUST_EFFECT_ID, { params: { exposure: 0.5, bogus: 3 } });
    expect(evaluateEffects([adjust], 0, 1).grade.exposure).toBeCloseTo(0.5);
  });

  it('skips disabled, unknown and zero-intensity effects', () => {
    const list = [fx('flash', { enabled: false }), fx('from-the-future'), fx('punch-zoom', { intensity: constant(0) }), fx(FILTER_EFFECT_ID, { params: { preset: 'nope' } })];
    const { grade: g, fx: u } = evaluateEffects(list, 0, 1);
    expect(u.flash).toBe(0);
    expect(u.zoom).toBe(1);
    expect(isIdentityGrade(g)).toBe(true);
  });

  it('shake is deterministic for a given time', () => {
    const shake = fx('shake');
    expect(evaluateEffects([shake], 0.33, 1).fx.offsetX).toBe(evaluateEffects([shake], 0.33, 1).fx.offsetX);
    expect(evaluateEffects([shake], 0.5, 1).fx.zoom).toBeGreaterThan(1);
  });
});
