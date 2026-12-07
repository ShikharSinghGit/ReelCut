import { valueAt } from '@reelai/animation-engine';
import type { EffectInstance } from '@reelai/shared-types';
import { addGrade, gradeFromParams, IDENTITY_GRADE, type GradeParams } from './grade';
import { filterPreset } from './presets';

/** Effect id of a filter preset on a clip. params.preset holds the preset id, intensity the amount. */
export const FILTER_EFFECT_ID = 'filter';
/** Effect id of manual colour adjustments. params hold GradeParams values. */
export const ADJUST_EFFECT_ID = 'adjust';

/** Per-layer values the compositor's shaders read. Neutral values do nothing. */
export interface EffectUniforms {
  /** Scale multiplier around the frame centre. */
  zoom: number;
  /** Translation as a fraction of the frame size. */
  offsetX: number;
  offsetY: number;
  /** White overlay, 0 to 1. */
  flash: number;
  /** Red and blue channel offset, as a fraction of the frame width. */
  rgbSplit: number;
  /** Blur radius, as a fraction of the frame width. */
  blur: number;
  /** Glitch strength, 0 to 1. */
  glitch: number;
  /** Soft glow (blurred highlights added back), 0 to 1. */
  glow: number;
  /** Seconds, for animated noise. */
  time: number;
}

export const NEUTRAL_FX: Readonly<EffectUniforms> = Object.freeze({ zoom: 1, offsetX: 0, offsetY: 0, flash: 0, rgbSplit: 0, blur: 0, glitch: 0, glow: 0, time: 0 });

export type Envelope = 'decay' | 'pulse' | 'sustain' | 'ramp';

export const EFFECT_CATEGORIES = ['Impact', 'Motion', 'Stylise', 'Light', 'Retro', 'Colour'] as const;
export type EffectCategory = (typeof EFFECT_CATEGORIES)[number];

interface Acc {
  grade: GradeParams;
  fx: EffectUniforms;
}

export interface EffectDefinition {
  id: string;
  name: string;
  category: EffectCategory;
  description: string;
  /** Shape of the effect over its range. */
  envelope: Envelope;
  /** Length when added at the playhead. Null means the whole clip. */
  defaultDurationSec: number | null;
  defaultIntensity: number;
  /** Adds the effect at `amount` (intensity × envelope) to the accumulated uniforms. */
  apply(acc: Acc, amount: number, localTime: number): void;
}

/** Deterministic wobble from a few incommensurate sines, so shake is identical on every render. */
const wobble = (t: number, seed: number) => (Math.sin(t * 31.7 + seed) * 0.6 + Math.sin(t * 17.3 + seed * 2.1) * 0.4);
/** Two quick beats then a rest, about 70 beats a minute. */
const heartbeat = (t: number) => {
  const x = (t * 1.15) % 1;
  return Math.max(0, Math.sin(Math.PI * Math.min(1, x / 0.14))) * (x < 0.14 ? 1 : 0) + Math.max(0, Math.sin(Math.PI * Math.min(1, (x - 0.22) / 0.14))) * (x >= 0.22 && x < 0.36 ? 0.7 : 0);
};

export const EFFECT_DEFINITIONS: readonly EffectDefinition[] = [
  {
    id: 'flash', name: 'Flash', category: 'Impact', description: 'A white flash that fades out. Good on a drop.', envelope: 'decay', defaultDurationSec: 0.15, defaultIntensity: 0.8,
    apply: (a, k) => void (a.fx.flash = Math.max(a.fx.flash, k)),
  },
  {
    id: 'punch-zoom', name: 'Punch zoom', category: 'Impact', description: 'A quick zoom in that settles back.', envelope: 'decay', defaultDurationSec: 0.35, defaultIntensity: 0.7,
    apply: (a, k) => void (a.fx.zoom *= 1 + 0.15 * k),
  },
  {
    id: 'zoom-pulse', name: 'Zoom pulse', category: 'Impact', description: 'A gentle zoom in and out, like a heartbeat.', envelope: 'pulse', defaultDurationSec: 0.25, defaultIntensity: 0.5,
    apply: (a, k) => void (a.fx.zoom *= 1 + 0.08 * k),
  },
  {
    id: 'light-pulse', name: 'Light pulse', category: 'Impact', description: 'Brightens and returns.', envelope: 'pulse', defaultDurationSec: 0.3, defaultIntensity: 0.6,
    apply: (a, k) => void (a.grade = addGrade(a.grade, { exposure: 0.8 }, k)),
  },
  {
    id: 'rgb-split', name: 'RGB split', category: 'Stylise', description: 'Separates the colour channels.', envelope: 'decay', defaultDurationSec: 0.2, defaultIntensity: 0.6,
    apply: (a, k) => void (a.fx.rgbSplit += 0.012 * k),
  },
  {
    id: 'glitch', name: 'Glitch', category: 'Stylise', description: 'Digital tearing with shifted bands.', envelope: 'sustain', defaultDurationSec: 0.5, defaultIntensity: 0.6,
    apply: (a, k) => {
      a.fx.glitch = Math.max(a.fx.glitch, k);
      a.fx.rgbSplit += 0.006 * k;
    },
  },
  {
    id: 'shake', name: 'Camera shake', category: 'Motion', description: 'Handheld-style shake.', envelope: 'sustain', defaultDurationSec: 0.6, defaultIntensity: 0.5,
    apply: (a, k, t) => {
      a.fx.offsetX += 0.02 * k * wobble(t, 1.3);
      a.fx.offsetY += 0.02 * k * wobble(t, 4.7);
      // Zoom in slightly so the shaken frame never shows its edges.
      a.fx.zoom *= 1 + 0.045 * k;
    },
  },
  {
    id: 'slow-zoom', name: 'Slow zoom', category: 'Motion', description: 'A slow push in over the whole range.', envelope: 'ramp', defaultDurationSec: null, defaultIntensity: 0.5,
    apply: (a, k) => void (a.fx.zoom *= 1 + 0.12 * k),
  },
  {
    id: 'blur', name: 'Blur', category: 'Stylise', description: 'Softens the whole frame.', envelope: 'sustain', defaultDurationSec: 1, defaultIntensity: 0.5,
    apply: (a, k) => void (a.fx.blur += 0.01 * k),
  },
  {
    id: 'glow', name: 'Dreamy glow', category: 'Stylise', description: 'Soft bloom around bright areas.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.5,
    apply: (a, k) => void (a.fx.glow = Math.min(1, a.fx.glow + k)),
  },
  {
    id: 'black-white', name: 'Black & white', category: 'Colour', description: 'Drains the colour.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 1,
    apply: (a, k) => void (a.grade = addGrade(a.grade, { mono: 1 }, k)),
  },
  {
    id: 'vignette', name: 'Vignette', category: 'Colour', description: 'Darkens the corners to focus the eye.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.6,
    apply: (a, k) => void (a.grade = addGrade(a.grade, { vignette: 1 }, k)),
  },
  {
    id: 'strobe', name: 'Strobe', category: 'Impact', description: 'Rapid white flashes, eight a second.', envelope: 'sustain', defaultDurationSec: 0.8, defaultIntensity: 0.6,
    apply: (a, k, t) => void (a.fx.flash = Math.max(a.fx.flash, (t * 8) % 1 < 0.35 ? 0.75 * k : 0)),
  },
  {
    id: 'heartbeat', name: 'Heartbeat', category: 'Impact', description: 'A double-beat zoom that repeats.', envelope: 'sustain', defaultDurationSec: 2, defaultIntensity: 0.6,
    apply: (a, k, t) => void (a.fx.zoom *= 1 + 0.07 * k * heartbeat(t)),
  },
  {
    id: 'chroma-pulse', name: 'Chroma pulse', category: 'Impact', description: 'Colour channels burst apart and snap back.', envelope: 'pulse', defaultDurationSec: 0.4, defaultIntensity: 0.7,
    apply: (a, k) => {
      a.fx.rgbSplit += 0.02 * k;
      a.fx.zoom *= 1 + 0.04 * k;
    },
  },
  {
    id: 'zoom-out', name: 'Zoom out', category: 'Motion', description: 'Starts close and pulls back to the full frame.', envelope: 'decay', defaultDurationSec: null, defaultIntensity: 0.6,
    apply: (a, k) => void (a.fx.zoom *= 1 + 0.2 * k),
  },
  {
    id: 'ken-burns', name: 'Ken Burns', category: 'Motion', description: 'A slow push in with a gentle pan, for stills and calm shots.', envelope: 'ramp', defaultDurationSec: null, defaultIntensity: 0.6,
    apply: (a, k) => {
      a.fx.zoom *= 1 + 0.16 * k;
      a.fx.offsetX += 0.035 * k;
      a.fx.offsetY -= 0.015 * k;
    },
  },
  {
    id: 'drift', name: 'Float', category: 'Motion', description: 'A slow floating drift, like a gimbal.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.5,
    apply: (a, k, t) => {
      a.fx.offsetX += 0.018 * k * Math.sin(t * 0.7);
      a.fx.offsetY += 0.012 * k * Math.cos(t * 0.53);
      a.fx.zoom *= 1 + 0.05 * k;
    },
  },
  {
    id: 'whip', name: 'Whip blur', category: 'Motion', description: 'A sideways motion blur that settles.', envelope: 'decay', defaultDurationSec: 0.3, defaultIntensity: 0.7,
    apply: (a, k) => {
      a.fx.blur += 0.018 * k;
      a.fx.offsetX += 0.05 * k;
      a.fx.zoom *= 1 + 0.06 * k;
    },
  },
  {
    id: 'focus-in', name: 'Focus in', category: 'Stylise', description: 'Starts blurred and pulls into focus.', envelope: 'decay', defaultDurationSec: 0.8, defaultIntensity: 0.8,
    apply: (a, k) => void (a.fx.blur += 0.016 * k),
  },
  {
    id: 'flicker', name: 'Flicker', category: 'Light', description: 'Uneven brightness, like a failing bulb.', envelope: 'sustain', defaultDurationSec: 1, defaultIntensity: 0.6,
    apply: (a, k, t) => void (a.grade = addGrade(a.grade, { exposure: 0.45 * Math.abs(wobble(t * 0.7, 2.2)) }, k)),
  },
  {
    id: 'light-leak', name: 'Light leak', category: 'Light', description: 'Warm, drifting film light across the frame.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.6,
    apply: (a, k, t) => {
      const breathe = 0.65 + 0.35 * Math.sin(t * 1.3);
      a.grade = addGrade(a.grade, { exposure: 0.25 * breathe, highlightTintHue: 28, highlightTintAmount: 0.55 * breathe, temperature: 0.25, fade: 0.08 }, k);
    },
  },
  {
    id: 'neon-glow', name: 'Neon glow', category: 'Light', description: 'Saturated colour with a bright bloom.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.6,
    apply: (a, k) => {
      a.fx.glow = Math.min(1, a.fx.glow + 0.8 * k);
      a.grade = addGrade(a.grade, { saturation: 0.35, vibrance: 0.3, contrast: 0.12 }, k);
    },
  },
  {
    id: 'vhs', name: 'VHS', category: 'Retro', description: 'Tape wobble, colour bleed and soft grain.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.7,
    apply: (a, k) => {
      a.fx.glitch = Math.max(a.fx.glitch, 0.25 * k);
      a.fx.rgbSplit += 0.004 * k;
      a.grade = addGrade(a.grade, { saturation: -0.2, contrast: -0.1, fade: 0.3, grain: 0.6, temperature: 0.08 }, k);
    },
  },
  {
    id: 'film-grain', name: 'Film grain', category: 'Retro', description: 'Fine moving grain.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.7,
    apply: (a, k) => void (a.grade = addGrade(a.grade, { grain: 1 }, k)),
  },
  {
    id: 'old-film', name: 'Old film', category: 'Retro', description: 'Sepia tone, flicker, grain and dark corners.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.8,
    apply: (a, k, t) =>
      void (a.grade = addGrade(
        a.grade,
        { mono: 0.75, highlightTintHue: 38, highlightTintAmount: 0.45, shadowTintHue: 25, shadowTintAmount: 0.3, grain: 0.8, vignette: 0.8, fade: 0.25, exposure: 0.12 * wobble(t * 0.5, 7.1) },
        k,
      )),
  },
  {
    id: 'colour-pop', name: 'Colour pop', category: 'Colour', description: 'Richer, punchier colour.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.7,
    apply: (a, k) => void (a.grade = addGrade(a.grade, { saturation: 0.45, vibrance: 0.4, contrast: 0.15 }, k)),
  },
  {
    id: 'hue-cycle', name: 'Colour cycle', category: 'Colour', description: 'Hues slowly rotate through the spectrum.', envelope: 'sustain', defaultDurationSec: null, defaultIntensity: 0.6,
    apply: (a, k, t) => void (a.grade = addGrade(a.grade, { hue: 150 * Math.sin(t * 0.9) }, k)),
  },
];

const BY_ID = new Map(EFFECT_DEFINITIONS.map((d) => [d.id, d]));

export function effectDefinition(id: string): EffectDefinition | null {
  return BY_ID.get(id) ?? null;
}

/** Envelope value at progress p (0 to 1) through the effect's range. */
export function envelope(kind: Envelope, p: number): number {
  const x = Math.min(1, Math.max(0, p));
  switch (kind) {
    case 'decay':
      return 1 - x;
    case 'pulse':
      return Math.sin(Math.PI * x);
    case 'ramp':
      return x;
    case 'sustain':
      // Short fades at both ends avoid a pop.
      return Math.min(1, x / 0.08, (1 - x) / 0.08);
  }
}

/**
 * Everything a clip's effects do at a clip-relative time: the combined colour
 * grade (filter preset, manual adjustments, colour effects) and the shader
 * uniforms. Disabled effects, effects outside their range and unknown effect
 * ids (from a newer version) are skipped.
 */
export function evaluateEffects(effects: readonly EffectInstance[], localTime: number, clipDuration: number): { grade: GradeParams; fx: EffectUniforms } {
  const acc: Acc = { grade: { ...IDENTITY_GRADE }, fx: { ...NEUTRAL_FX, time: localTime } };
  for (const effect of effects) {
    if (!effect.enabled) continue;
    const start = effect.range?.start ?? 0;
    const end = effect.range?.end ?? clipDuration;
    if (localTime < start || localTime > end || end <= start) continue;
    const intensity = Math.min(1, Math.max(0, valueAt(effect.intensity, localTime)));
    if (intensity <= 0) continue;
    if (effect.effectId === FILTER_EFFECT_ID) {
      const preset = typeof effect.params.preset === 'string' ? filterPreset(effect.params.preset) : null;
      if (preset) acc.grade = addGrade(acc.grade, preset.grade, intensity);
      continue;
    }
    if (effect.effectId === ADJUST_EFFECT_ID) {
      acc.grade = addGrade(acc.grade, gradeFromParams(effect.params), intensity);
      continue;
    }
    const def = BY_ID.get(effect.effectId);
    if (!def) continue;
    const p = (localTime - start) / (end - start);
    def.apply(acc, intensity * envelope(def.envelope, p), localTime);
  }
  return acc;
}
