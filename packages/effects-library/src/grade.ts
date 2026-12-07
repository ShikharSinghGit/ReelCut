/**
 * Colour grading primitives. Every filter preset, the manual "Adjust" panel and
 * the colour-based effects are combinations of these parameters, so there is
 * one implementation of each operation: `GRADE_GLSL` for the GPU, and
 * `gradePixel`, which mirrors it line by line, for tests, filter swatches and
 * the Canvas2D fallback's previews.
 *
 * Values are applied to gamma-encoded sRGB, as most consumer editors do. This is
 * not a scene-linear grading pipeline.
 */
export interface GradeParams {
  /** Stops of exposure, -2 to 2. */
  exposure: number;
  /** -1 to 1. */
  contrast: number;
  /** -1 (grey) to 1. */
  saturation: number;
  /** Saturation that favours muted colours, -1 to 1. */
  vibrance: number;
  /** Warm (+) or cool (−), -1 to 1. */
  temperature: number;
  /** Magenta (+) or green (−), -1 to 1. */
  tint: number;
  /** Brighten (+) or recover (−) highlights, -1 to 1. */
  highlights: number;
  /** Lift (+) or crush (−) shadows, -1 to 1. */
  shadows: number;
  /** Hue rotation in degrees, -180 to 180. */
  hue: number;
  /** Split toning: hue (0 to 360) and strength (0 to 1) added to shadows and highlights. */
  shadowTintHue: number;
  shadowTintAmount: number;
  highlightTintHue: number;
  highlightTintAmount: number;
  /** Black and white, 0 to 1. */
  mono: number;
  /** Lifted blacks, 0 to 1. */
  fade: number;
  /** Darkened corners, 0 to 1. */
  vignette: number;
  /** Film grain, 0 to 1. */
  grain: number;
}

/** Order of the parameters in the GPU uniform array. Append only. */
export const GRADE_KEYS = [
  'exposure',
  'contrast',
  'saturation',
  'vibrance',
  'temperature',
  'tint',
  'highlights',
  'shadows',
  'hue',
  'shadowTintHue',
  'shadowTintAmount',
  'highlightTintHue',
  'highlightTintAmount',
  'mono',
  'fade',
  'vignette',
  'grain',
] as const satisfies readonly (keyof GradeParams)[];

export type GradeKey = (typeof GRADE_KEYS)[number];

export const IDENTITY_GRADE: GradeParams = Object.freeze({
  exposure: 0,
  contrast: 0,
  saturation: 0,
  vibrance: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  hue: 0,
  shadowTintHue: 0,
  shadowTintAmount: 0,
  highlightTintHue: 0,
  highlightTintAmount: 0,
  mono: 0,
  fade: 0,
  vignette: 0,
  grain: 0,
});

export interface GradeRange {
  key: GradeKey;
  label: string;
  min: number;
  max: number;
  step: number;
}

/** Ranges for the manual Adjust controls. */
export const ADJUST_CONTROLS: GradeRange[] = [
  { key: 'exposure', label: 'Exposure', min: -2, max: 2, step: 0.05 },
  { key: 'contrast', label: 'Contrast', min: -1, max: 1, step: 0.01 },
  { key: 'saturation', label: 'Saturation', min: -1, max: 1, step: 0.01 },
  { key: 'vibrance', label: 'Vibrance', min: -1, max: 1, step: 0.01 },
  { key: 'temperature', label: 'Temperature', min: -1, max: 1, step: 0.01 },
  { key: 'tint', label: 'Tint', min: -1, max: 1, step: 0.01 },
  { key: 'highlights', label: 'Highlights', min: -1, max: 1, step: 0.01 },
  { key: 'shadows', label: 'Shadows', min: -1, max: 1, step: 0.01 },
  { key: 'hue', label: 'Hue', min: -180, max: 180, step: 1 },
  { key: 'fade', label: 'Fade', min: 0, max: 1, step: 0.01 },
  { key: 'vignette', label: 'Vignette', min: 0, max: 1, step: 0.01 },
  { key: 'grain', label: 'Grain', min: 0, max: 1, step: 0.01 },
];

const HUE_KEYS = new Set<GradeKey>(['shadowTintHue', 'highlightTintHue']);
const RANGES: Record<GradeKey, [number, number]> = {
  exposure: [-2, 2],
  contrast: [-1, 1],
  saturation: [-1, 1],
  vibrance: [-1, 1],
  temperature: [-1, 1],
  tint: [-1, 1],
  highlights: [-1, 1],
  shadows: [-1, 1],
  hue: [-180, 180],
  shadowTintHue: [0, 360],
  shadowTintAmount: [0, 1],
  highlightTintHue: [0, 360],
  highlightTintAmount: [0, 1],
  mono: [0, 1],
  fade: [0, 1],
  vignette: [0, 1],
  grain: [0, 1],
};

export function clampGrade(g: GradeParams): GradeParams {
  const out = { ...g };
  for (const key of GRADE_KEYS) {
    const [lo, hi] = RANGES[key];
    const v = Number.isFinite(g[key]) ? g[key] : 0;
    out[key] = HUE_KEYS.has(key) ? ((v % 360) + 360) % 360 : Math.min(hi, Math.max(lo, v));
  }
  return out;
}

/** Reads grade values from untrusted effect params, ignoring unknown keys and bad values. */
export function gradeFromParams(params: Record<string, unknown>): Partial<GradeParams> {
  const out: Partial<GradeParams> = {};
  for (const key of GRADE_KEYS) {
    const v = params[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
  }
  return out;
}

/**
 * Adds a partial grade, scaled by an amount, onto a base. Tint hues are not
 * scaled: the strongest tint's hue wins and its amount is scaled.
 */
export function addGrade(base: GradeParams, add: Partial<GradeParams>, amount = 1): GradeParams {
  const out = { ...base };
  for (const key of GRADE_KEYS) {
    const v = add[key];
    if (v === undefined || HUE_KEYS.has(key)) continue;
    out[key] = out[key] + v * amount;
  }
  if (add.shadowTintAmount !== undefined && add.shadowTintAmount * amount >= base.shadowTintAmount) out.shadowTintHue = add.shadowTintHue ?? base.shadowTintHue;
  if (add.highlightTintAmount !== undefined && add.highlightTintAmount * amount >= base.highlightTintAmount) out.highlightTintHue = add.highlightTintHue ?? base.highlightTintHue;
  return out;
}

export function isIdentityGrade(g: GradeParams): boolean {
  return GRADE_KEYS.every((k) => HUE_KEYS.has(k) || Math.abs(g[k]) < 1e-6);
}

/** The grade as a flat array, in GRADE_KEYS order, for a GPU uniform. */
export function gradeToArray(g: GradeParams, out = new Float32Array(GRADE_KEYS.length)): Float32Array {
  const c = clampGrade(g);
  GRADE_KEYS.forEach((k, i) => (out[i] = c[k]));
  return out;
}

// ─── CPU reference ──────────────────────────────────────────────────────────

type RGB = [number, number, number];
const luma = (c: RGB) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Fully saturated colour for a hue in degrees. */
export function hueColor(hue: number): RGB {
  const h = (((hue % 360) + 360) % 360) / 60;
  const f = (n: number) => {
    const k = (n + h) % 6;
    return 1 - Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

/**
 * Grades one pixel (sRGB, 0 to 1). `uv` is the pixel position in the frame (0
 * to 1) for the vignette; `noise` (0 to 1) drives grain. Mirrors GRADE_GLSL.
 */
export function gradePixel(input: RGB, grade: GradeParams, uv: [number, number] = [0.5, 0.5], noise = 0.5): RGB {
  const g = clampGrade(grade);
  let c: RGB = [...input];
  const exp = 2 ** g.exposure;
  c = [c[0] * exp, c[1] * exp, c[2] * exp];
  c = [c[0] + g.temperature * 0.1, c[1] - g.tint * 0.08, c[2] - g.temperature * 0.1];
  c = c.map((v) => (v - 0.5) * (1 + g.contrast) + 0.5) as RGB;
  let l = luma(c);
  const shadowMask = 1 - smoothstep(0, 0.5, l);
  const highlightMask = smoothstep(0.5, 1, l);
  c = c.map((v) => v + g.shadows * 0.25 * shadowMask + g.highlights * 0.25 * highlightMask) as RGB;
  l = luma(c);
  const sat = Math.max(...c) - Math.min(...c);
  const s = (1 + g.saturation) * (1 + g.vibrance * (1 - Math.min(1, Math.max(0, sat))));
  c = c.map((v) => mix(l, v, s)) as RGB;
  if (g.hue !== 0) {
    const a = (g.hue * Math.PI) / 180;
    const y = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    let i = 0.596 * c[0] - 0.274 * c[1] - 0.322 * c[2];
    let q = 0.211 * c[0] - 0.523 * c[1] + 0.312 * c[2];
    [i, q] = [i * Math.cos(a) - q * Math.sin(a), i * Math.sin(a) + q * Math.cos(a)];
    c = [y + 0.956 * i + 0.621 * q, y - 0.272 * i - 0.647 * q, y - 1.106 * i + 1.703 * q];
  }
  l = luma(c);
  const sm = 1 - smoothstep(0, 0.5, l);
  const hm = smoothstep(0.5, 1, l);
  const st = hueColor(g.shadowTintHue);
  const ht = hueColor(g.highlightTintHue);
  c = c.map((v, k) => v + (st[k]! - 0.5) * g.shadowTintAmount * 0.25 * sm + (ht[k]! - 0.5) * g.highlightTintAmount * 0.25 * hm) as RGB;
  l = luma(c);
  c = c.map((v) => mix(v, l, g.mono)) as RGB;
  c = c.map((v) => v * (1 - 0.15 * g.fade) + 0.1 * g.fade) as RGB;
  const d = Math.hypot(uv[0] - 0.5, uv[1] - 0.5) / Math.SQRT1_2;
  const vig = 1 - g.vignette * 0.8 * smoothstep(0.4, 1, d);
  c = c.map((v) => v * vig + (noise - 0.5) * g.grain * 0.15) as RGB;
  return c.map((v) => Math.min(1, Math.max(0, v))) as RGB;
}

/**
 * GLSL ES 3.0 version of gradePixel. Defines `vec3 applyGrade(vec3 c, vec2 uv,
 * float noise)` reading `uniform float uGrade[GRADE_SIZE]`.
 */
export const GRADE_GLSL = /* glsl */ `
#define GRADE_SIZE ${GRADE_KEYS.length}
uniform float uGrade[GRADE_SIZE];

float gLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 gHue(float hue) {
  float h = mod(hue, 360.0) / 60.0;
  vec3 k = mod(vec3(5.0, 3.0, 1.0) + h, 6.0);
  return 1.0 - max(vec3(0.0), min(min(k, 4.0 - k), vec3(1.0)));
}

vec3 applyGrade(vec3 c, vec2 uv, float noise) {
  c *= exp2(uGrade[0]);
  c += vec3(uGrade[4] * 0.1, -uGrade[5] * 0.08, -uGrade[4] * 0.1);
  c = (c - 0.5) * (1.0 + uGrade[1]) + 0.5;
  float l = gLuma(c);
  float shadowMask = 1.0 - smoothstep(0.0, 0.5, l);
  float highlightMask = smoothstep(0.5, 1.0, l);
  c += uGrade[7] * 0.25 * shadowMask + uGrade[6] * 0.25 * highlightMask;
  l = gLuma(c);
  float sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  float s = (1.0 + uGrade[2]) * (1.0 + uGrade[3] * (1.0 - clamp(sat, 0.0, 1.0)));
  c = mix(vec3(l), c, s);
  if (uGrade[8] != 0.0) {
    float a = radians(uGrade[8]);
    float y = dot(c, vec3(0.299, 0.587, 0.114));
    float i = dot(c, vec3(0.596, -0.274, -0.322));
    float q = dot(c, vec3(0.211, -0.523, 0.312));
    float i2 = i * cos(a) - q * sin(a);
    float q2 = i * sin(a) + q * cos(a);
    c = vec3(y + 0.956 * i2 + 0.621 * q2, y - 0.272 * i2 - 0.647 * q2, y - 1.106 * i2 + 1.703 * q2);
  }
  l = gLuma(c);
  float sm = 1.0 - smoothstep(0.0, 0.5, l);
  float hm = smoothstep(0.5, 1.0, l);
  c += (gHue(uGrade[9]) - 0.5) * uGrade[10] * 0.25 * sm + (gHue(uGrade[11]) - 0.5) * uGrade[12] * 0.25 * hm;
  l = gLuma(c);
  c = mix(c, vec3(l), uGrade[13]);
  c = c * (1.0 - 0.15 * uGrade[14]) + 0.1 * uGrade[14];
  float d = length(uv - 0.5) / 0.70710678;
  c *= 1.0 - uGrade[15] * 0.8 * smoothstep(0.4, 1.0, d);
  c += (noise - 0.5) * uGrade[16] * 0.15;
  return clamp(c, 0.0, 1.0);
}
`;

/**
 * An approximate CSS filter for the Canvas2D fallback, which cannot run the
 * shader. Exposure, contrast, saturation, hue, mono and temperature (as sepia)
 * map across. Split toning, highlights, shadows, fade, vignette and grain do not.
 */
export function cssFilterFor(grade: GradeParams): string {
  const g = clampGrade(grade);
  const parts: string[] = [];
  if (g.exposure) parts.push(`brightness(${(2 ** g.exposure).toFixed(3)})`);
  if (g.contrast) parts.push(`contrast(${(1 + g.contrast).toFixed(3)})`);
  const sat = (1 + g.saturation) * (1 + g.vibrance * 0.5);
  if (Math.abs(sat - 1) > 1e-3) parts.push(`saturate(${Math.max(0, sat).toFixed(3)})`);
  if (g.hue) parts.push(`hue-rotate(${g.hue.toFixed(1)}deg)`);
  if (g.mono) parts.push(`grayscale(${g.mono.toFixed(3)})`);
  if (g.temperature > 0) parts.push(`sepia(${(g.temperature * 0.35).toFixed(3)})`);
  if (g.fade) parts.push(`contrast(${(1 - 0.15 * g.fade).toFixed(3)}) brightness(${(1 + 0.08 * g.fade).toFixed(3)})`);
  return parts.length ? parts.join(' ') : 'none';
}
